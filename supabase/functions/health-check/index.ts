// supabase/functions/health-check/index.ts
//
// The five-minute health check (migration 0034). pg_cron calls
// health_invoke(), which POSTs here through pg_net with the token from
// public.health_settings; Admin -> Health -> "Run checks now" does the same.
//
// It walks every stage a runner goes through the way a runner's browser does
// -- the public anon key, the same URLs -- plus what only the server can see:
// payments Razorpay took that no entry recorded. It adds the database's own
// checks (health_db_checks()), stores the run (record_health_run()), and
// emails the alert recipients when something starts failing, every hour while
// a critical problem lasts, and when it is fixed.
//
// Nothing here writes to registrations or payments. The registration probes
// send deliberately incomplete forms, which the database refuses at its first
// field check (date of birth, waivers) after confirming that the event and
// the category take entries. The payment probes ask for an order for an entry
// that does not exist and send signatures that cannot match.
//
// DEPLOY
//   npm run supabase -- functions deploy health-check --no-verify-jwt
//   (it checks the caller itself with the token: pg_net has no user JWT)
//
// SECRETS: none of its own. SUPABASE_URL, SUPABASE_ANON_KEY and
// SUPABASE_SERVICE_ROLE_KEY are always present; RAZORPAY_KEY_ID /
// RAZORPAY_KEY_SECRET (payments) and RESEND_API_KEY / MAIL_FROM (email) are
// the ones the other functions use. RESEND_API_KEY is copied into Vault
// (health_alert_resend_key) so the database's watchdog can still email when
// this function cannot run.

import { CORS, env, json, safeEqual, serviceClient } from '../_shared/edge.ts';
import { sendEmail } from '../_shared/resend.ts';

type Status = 'ok' | 'warn' | 'fail' | 'skip';

interface Check {
  id: string;
  stage: string;
  label: string;
  status: Status;
  detail: string;
  hint?: string;
  /** 'now' = email on the first failure; otherwise after two runs in a row. */
  notify?: 'now' | 'confirm';
  latency_ms?: number;
  data?: Record<string, unknown>;
}

interface AlertItem {
  id: string;
  stage: string;
  label: string;
  status: Status;
  detail?: string;
  hint?: string;
  since?: string;
  was?: string;
  previous_detail?: string;
}

interface RunResult {
  run_id: number;
  muted: boolean;
  recipients: string[];
  from: string | null;
  problems: AlertItem[];
  reminders: AlertItem[];
  recovered: AlertItem[];
  failing: AlertItem[];
  counts: { ok: number; warn: number; fail: number };
}

const STAGE = {
  site: 'Website',
  race: 'Race info',
  media: 'Photos & course maps',
  coupon: 'Discount code',
  form: 'Registration form',
  pay: 'Payment',
  email: 'Emails',
  admin: 'Admin login',
};

const UA = { 'User-Agent': 'GODA-health-check/1.0 (+site monitor)' };

const HINT_RESTRICTED =
  'Supabase has restricted the project (usage over the plan, as on 7 Dec). Supabase dashboard -> Organization -> Billing / Usage: upgrade or raise the spend cap.';
const HINT_SUPABASE =
  'Check the Supabase dashboard (project status, Logs) and status.supabase.com.';

/* ── HTTP ───────────────────────────────────────────────────────────────── */

interface Probe {
  status: number;
  ms: number;
  text: string;
  json: unknown;
  headers: Headers | null;
  error: string | null;
}

async function probe(
  url: string,
  init: RequestInit & { timeoutMs?: number; readBody?: boolean } = {},
): Promise<Probe> {
  const { timeoutMs = 10_000, readBody = true, ...rest } = init;
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...rest, signal: ctrl.signal });
    let text = '';
    if (readBody && rest.method !== 'HEAD') {
      text = await res.text();
    } else {
      await res.body?.cancel();
    }
    let parsed: unknown = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    return { status: res.status, ms: Date.now() - started, text, json: parsed, headers: res.headers, error: null };
  } catch (err) {
    return {
      status: 0,
      ms: Date.now() - started,
      text: '',
      json: null,
      headers: null,
      error: ctrl.signal.aborted ? `no answer within ${Math.round(timeoutMs / 1000)} s` : String((err as Error)?.message || err),
    };
  } finally {
    clearTimeout(timer);
  }
}

// deno-lint-ignore no-explicit-any
const field = (p: Probe, key: string): any => (p.json && typeof p.json === 'object' ? (p.json as Record<string, unknown>)[key] : undefined);

function describe(p: Probe): string {
  if (p.error) return p.error;
  const message = field(p, 'message') ?? field(p, 'error') ?? field(p, 'msg') ?? p.text.replace(/\s+/g, ' ').slice(0, 160);
  return `HTTP ${p.status}${message ? `: ${String(message).slice(0, 220)}` : ''}`;
}

/** The hint for a failed call to Supabase, by what came back. */
function supabaseHint(p: Probe, otherwise: string): string {
  if (p.status === 402 || /service for this project is restricted/i.test(p.text)) return HINT_RESTRICTED;
  if (p.status === 0 || p.status >= 500) return `${HINT_SUPABASE} ${otherwise}`;
  return otherwise;
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

const check = (
  id: string, stage: string, label: string, status: Status, detail: string, extra: Partial<Check> = {},
): Check => ({ id, stage, label, status, detail, ...extra });

/** A file that should be there, without downloading it: HEAD, or one byte if HEAD is not allowed. */
async function fileReachable(url: string): Promise<Probe> {
  const head = await probe(url, { method: 'HEAD', headers: UA });
  if (head.status === 400 || head.status === 405 || head.status === 501) {
    return probe(url, { headers: { ...UA, Range: 'bytes=0-0' }, readBody: false });
  }
  return head;
}

const fileOk = (p: Probe) => p.status === 200 || p.status === 206 || p.status === 304;

/* ── Context the checks share ───────────────────────────────────────────── */

interface Ctx {
  supabaseUrl: string;
  anon: string;
  siteUrl: string;
  rest: (path: string, init?: RequestInit) => Promise<Probe>;
  rpc: (fn: string, args: unknown) => Promise<Probe>;
  fn: (name: string, body: string, headers?: Record<string, string>) => Promise<Probe>;
}

interface RaceData {
  event: Record<string, unknown> | null;
  categories: Record<string, unknown>[];
}

/* ── Website ────────────────────────────────────────────────────────────── */

async function websiteChecks(ctx: Ctx): Promise<Check[]> {
  const origin = new URL(ctx.siteUrl).origin;
  const out: Check[] = [];

  const home = await probe(`${origin}/`, { headers: UA });
  const hasRoot = home.status === 200 && /id=["']root["']/.test(home.text);
  if (!hasRoot) {
    out.push(check('site.home', STAGE.site, 'Homepage loads', 'fail',
      home.status === 200 ? 'The page loaded without the app (no #root element).' : describe(home), {
        notify: 'now', latency_ms: home.ms,
        hint: 'Vercel -> the project -> Deployments: is the latest deploy Ready? Settings -> Domains: is the domain still assigned?',
      }));
  } else {
    out.push(check('site.home', STAGE.site, 'Homepage loads', home.ms > 6000 ? 'warn' : 'ok',
      home.ms > 6000 ? `Slow: ${secs(home.ms)}.` : `Loaded in ${secs(home.ms)}.`, { latency_ms: home.ms }));

    const script = /<script[^>]+src="(\/assets\/[^"]+\.js)"/.exec(home.text)?.[1]
      ?? /<script[^>]+src="([^"]+\.js)"/.exec(home.text)?.[1];
    if (!script) {
      out.push(check('site.assets', STAGE.site, 'Site code (JavaScript) loads', 'fail',
        'The homepage does not reference its JavaScript bundle.', { notify: 'now', hint: 'Redeploy the site on Vercel.' }));
    } else {
      const js = await probe(new URL(script, origin).toString(), { method: 'HEAD', headers: UA });
      const isJs = js.status === 200 && /javascript/i.test(js.headers?.get('content-type') ?? '');
      out.push(check('site.assets', STAGE.site, 'Site code (JavaScript) loads', isJs ? 'ok' : 'fail',
        isJs ? 'The current build is served.' : `${describe(js)} for ${script}`, {
          notify: 'now', latency_ms: js.ms,
          hint: 'A broken or half-finished deploy: Vercel -> Deployments -> redeploy, or promote the previous deploy.',
        }));
    }
  }

  // The other ways in: the address with or without www, and the pages runners are sent to.
  const host = new URL(origin).host;
  const twin = host.startsWith('www.') ? host.slice(4) : `www.${host}`;
  const targets = [`https://${twin}/`, `${origin}/register`, `${origin}/event`];
  const results = await Promise.all(targets.map((u) => probe(u, { headers: UA, readBody: false })));
  const broken = results
    .map((p, i) => (p.status === 200 ? null : `${targets[i]} -> ${describe(p)}`))
    .filter(Boolean);
  out.push(check('site.pages', STAGE.site, 'Other addresses and pages', broken.length ? 'fail' : 'ok',
    broken.length ? broken.join('; ') : `${twin}, /register and /event all open.`, {
      hint: 'Vercel -> Settings -> Domains (both addresses), and vercel.json rewrites.',
    }));

  return out;
}

/* ── Race info, photos, course maps ─────────────────────────────────────── */

async function raceChecks(ctx: Ctx, race: RaceData): Promise<Check[]> {
  const out: Check[] = [];

  const ev = await ctx.rest(
    'events?is_current=eq.true&select=id,name,date,registration_open,last_registration_date,hero_image,hero_video,featured_coupon_code&limit=1',
  );
  const rows = Array.isArray(ev.json) ? ev.json as Record<string, unknown>[] : [];
  if (ev.status !== 200) {
    out.push(check('race.api', STAGE.race, 'Race details reach visitors', 'fail',
      `The site cannot load the race: ${describe(ev)}`, {
        notify: 'now', latency_ms: ev.ms,
        hint: supabaseHint(ev, 'Visitors see no race date, categories or prices.'),
      }));
    return out;
  }
  if (!rows.length) {
    out.push(check('race.api', STAGE.race, 'Race details reach visitors', 'fail',
      'The database answered but returned no current event.', {
        notify: 'now', latency_ms: ev.ms, hint: 'Mark the 2026 edition as the current event (events.is_current).',
      }));
    return out;
  }
  race.event = rows[0];
  const eventId = String(race.event.id);
  out.push(check('race.api', STAGE.race, 'Race details reach visitors', ev.ms > 4000 ? 'warn' : 'ok',
    `${race.event.name}, ${race.event.date} (${secs(ev.ms)}).`, { latency_ms: ev.ms }));

  const enc = encodeURIComponent(eventId);
  const [cats, sched, settings] = await Promise.all([
    ctx.rest(`event_categories?event_id=eq.${enc}&select=name,price,status,route_gpx,max_slots&order=display_order`),
    ctx.rest(`event_schedule?event_id=eq.${enc}&select=id`),
    ctx.rest('site_settings?select=id&limit=1'),
  ]);
  race.categories = Array.isArray(cats.json) ? cats.json as Record<string, unknown>[] : [];
  const problems = [
    cats.status !== 200 ? `categories: ${describe(cats)}` : (race.categories.length ? null : 'no categories returned'),
    sched.status !== 200 ? `schedule: ${describe(sched)}` : null,
    settings.status !== 200 ? `site settings: ${describe(settings)}` : null,
  ].filter(Boolean);
  out.push(check('race.content', STAGE.race, 'Categories, prices and schedule reach visitors',
    problems.length ? 'fail' : 'ok',
    problems.length ? problems.join('; ') : `${race.categories.length} categories, ${Array.isArray(sched.json) ? sched.json.length : 0} schedule rows.`,
    { notify: 'now', hint: supabaseHint(cats.status !== 200 ? cats : sched, 'Check the table permissions (0009) and Admin -> Categories.') }));

  // Photos: the hero image and video the homepage opens with.
  const origin = new URL(ctx.siteUrl).origin;
  const media = [race.event.hero_image, race.event.hero_video]
    .filter((u): u is string => typeof u === 'string' && u.trim() !== '')
    .map((u) => (u.startsWith('/') ? `${origin}${u}` : u));
  if (media.length) {
    const seen = await Promise.all(media.map(fileReachable));
    const bad = seen.map((p, i) => (fileOk(p) ? null : `${media[i].split('/').pop()}: ${describe(p)}`)).filter(Boolean);
    out.push(check('media.hero', STAGE.media, 'Homepage photo and video', bad.length ? 'warn' : 'ok',
      bad.length ? bad.join('; ') : `${media.length === 2 ? 'Photo and video' : 'Photo'} load.`,
      { hint: bad.length ? 'Admin -> Website: upload them again. A 402 means Supabase restricted the project.' : undefined }));
  } else {
    out.push(check('media.hero', STAGE.media, 'Homepage photo and video', 'skip', 'None set; the built-in photo is used.'));
  }

  // Course maps: every GPX file a category points to.
  const mapped = race.categories.filter((c) => typeof c.route_gpx === 'string' && c.route_gpx);
  const unmapped = race.categories.filter((c) => !c.route_gpx).map((c) => String(c.name));
  if (mapped.length) {
    const seen = await Promise.all(mapped.map((c) => fileReachable(String(c.route_gpx))));
    const bad = seen.map((p, i) => (fileOk(p) ? null : `${mapped[i].name}: ${describe(p)}`)).filter(Boolean);
    out.push(check('media.gpx', STAGE.media, 'Course maps (GPX)', bad.length ? 'warn' : 'ok',
      (bad.length ? `Missing: ${bad.join('; ')}.` : `${mapped.length} course maps load.`)
        + (unmapped.length ? ` No map uploaded for ${unmapped.join(', ')}.` : ''),
      { hint: bad.length ? 'Admin -> Categories -> Course map: upload the GPX again.' : undefined }));
  } else {
    out.push(check('media.gpx', STAGE.media, 'Course maps (GPX)', 'skip', 'No category has a course map.'));
  }

  return out;
}

/* ── Discount code, registration forms ──────────────────────────────────── */

async function formChecks(ctx: Ctx, race: RaceData): Promise<Check[]> {
  const out: Check[] = [];
  const event = race.event;
  if (!event) return out;   // race.api already failed
  const eventId = String(event.id);
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);   // India
  const closedAsPlanned = typeof event.last_registration_date === 'string' && today > event.last_registration_date;
  const firstOpen = race.categories.find((c) => (c.status ?? 'Open') === 'Open') ?? race.categories[0];

  // The code the site advertises and applies.
  const code = typeof event.featured_coupon_code === 'string' ? event.featured_coupon_code : '';
  if (!code) {
    out.push(check('coupon.featured', STAGE.coupon, 'Site discount code works', 'skip', 'No code is shown on the site.'));
  } else if (!firstOpen) {
    out.push(check('coupon.featured', STAGE.coupon, 'Site discount code works', 'skip', 'No category to price it against.'));
  } else {
    const q = await ctx.rpc('preview_coupon', {
      p_code: code, p_event_id: eventId, p_categories: [firstOpen.name], p_is_group: false,
    });
    if (q.status !== 200) {
      out.push(check('coupon.featured', STAGE.coupon, 'Site discount code works', 'fail',
        `Checking ${code} failed: ${describe(q)}`, { hint: supabaseHint(q, 'The registration form cannot price entries.') }));
    } else if (field(q, 'valid') === true) {
      out.push(check('coupon.featured', STAGE.coupon, 'Site discount code works', 'ok', `${code} applies.`));
    } else {
      out.push(check('coupon.featured', STAGE.coupon, 'Site discount code works', 'warn',
        `The site advertises ${code}, but the database says it does not apply (${field(q, 'reason') ?? 'no reason given'}).`, {
          notify: 'now',
          hint: 'Admin -> Coupons: check its dates, usage limit and categories, or pick another code under "Show on site".',
        }));
    }
  }

  // Solo form, once per category. The payload stops at the date-of-birth
  // check, after the event and the category have been accepted. Every other
  // field is also invalid, so no reordering of the checks could let it in.
  const probeBody = (category: unknown) => ({
    event_id: eventId, category, dob: '', waivers_accepted: false,
    email: 'health-check@invalid', first_name: '', last_name: '',
  });
  const solo = await Promise.all(race.categories.map((c) => ctx.rpc('create_registration', { payload: probeBody(c.name) })));
  solo.forEach((p, i) => {
    const name = String(race.categories[i].name);
    const id = `form.solo.${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
    const label = `Registration form: ${name}`;
    const message = field(p, 'message');
    if (p.status >= 200 && p.status < 300) {
      out.push(check(id, STAGE.form, label, 'fail',
        'The test entry was ACCEPTED: the form\'s checks have changed. Delete the entry for health-check@invalid.', { notify: 'now' }));
    } else if (message === 'DOB_REQUIRED') {
      out.push(check(id, STAGE.form, label, 'ok', 'Taking entries.', { latency_ms: p.ms }));
    } else if (message === 'REGISTRATION_CLOSED') {
      out.push(check(id, STAGE.form, label, closedAsPlanned ? 'ok' : 'warn',
        closedAsPlanned ? 'Closed, as planned.' : 'Registration is closed: the form refuses every entry.',
        { notify: 'now', hint: 'Admin -> Settings: registration open, last registration date.' }));
    } else if (message === 'CATEGORY_FULL') {
      out.push(check(id, STAGE.form, label, 'warn', 'Full: the form refuses new entries.', {
        notify: 'now', hint: 'Admin -> Categories: raise the places if that is intended.',
      }));
    } else if (message === 'CATEGORY_UNAVAILABLE') {
      out.push(check(id, STAGE.form, label, 'warn', 'Not open: its status in Admin -> Categories is not "Open".'));
    } else {
      out.push(check(id, STAGE.form, label, 'fail', `Submitting fails: ${describe(p)}`, {
        notify: 'now', latency_ms: p.ms,
        hint: supabaseHint(p, 'Admin -> Activity shows what runners are told. create_registration() is in migration 0030.'),
      }));
    }
  });

  // Group form: stops at the waivers check.
  const group = await ctx.rpc('create_group_registration', { payload: { event_id: eventId, waivers_accepted: false } });
  const groupMessage = field(group, 'message');
  out.push(
    groupMessage === 'WAIVERS_REQUIRED'
      ? check('form.group', STAGE.form, 'Group registration form', 'ok', 'Taking entries.', { latency_ms: group.ms })
      : groupMessage === 'REGISTRATION_CLOSED'
        ? check('form.group', STAGE.form, 'Group registration form', closedAsPlanned ? 'ok' : 'warn',
            closedAsPlanned ? 'Closed, as planned.' : 'Registration is closed.', { notify: 'now' })
        : check('form.group', STAGE.form, 'Group registration form', 'fail', `Submitting fails: ${describe(group)}`, {
            notify: 'now', hint: supabaseHint(group, 'create_group_registration() is in migration 0030.'),
          }),
  );

  // What the form asks before it submits: places left, and "already registered?".
  const [places, dupe] = await Promise.all([
    ctx.rpc('get_category_availability', { p_event_id: eventId }),
    ctx.rpc('is_runner_registered', {
      p_email: 'health-check@invalid', p_first_name: 'Health', p_last_name: 'Check', p_event_id: eventId,
    }),
  ]);
  const helperProblems = [
    places.status !== 200 ? `places left: ${describe(places)}` : null,
    dupe.status !== 200 ? `already-registered check: ${describe(dupe)}` : null,
  ].filter(Boolean);
  const low = Array.isArray(places.json)
    ? (places.json as { name: string; slots_left: number | null }[])
        .filter((c) => c.slots_left !== null && c.slots_left <= 10)
        .map((c) => `${c.name}: ${c.slots_left} left`)
    : [];
  out.push(check('form.helpers', STAGE.form, 'Places left and duplicate check', helperProblems.length ? 'fail' : 'ok',
    helperProblems.length ? helperProblems.join('; ') : (low.length ? `Working. Nearly full: ${low.join(', ')}.` : 'Working.'),
    { hint: helperProblems.length ? supabaseHint(places.status !== 200 ? places : dupe, 'The form cannot move past the first step.') : undefined }));

  return out;
}

/* ── Payment ────────────────────────────────────────────────────────────── */

async function razorpayGet(path: string, keyId: string, secret: string): Promise<Probe> {
  return probe(`https://api.razorpay.com/v1${path}`, {
    headers: { Authorization: `Basic ${btoa(`${keyId}:${secret}`)}` },
  });
}

async function paymentChecks(ctx: Ctx, onlinePayment: boolean): Promise<Check[]> {
  const out: Check[] = [];
  const zeros = '0'.repeat(64);

  const [order, verify, webhook] = await Promise.all([
    ctx.fn('razorpay-order', JSON.stringify({ registrationId: crypto.randomUUID() })),
    ctx.fn('razorpay-verify', JSON.stringify({
      razorpay_order_id: 'order_HealthCheck0000', razorpay_payment_id: 'pay_HealthCheck0000', razorpay_signature: zeros,
    })),
    ctx.fn('razorpay-webhook', '{}', { 'x-razorpay-signature': zeros }),
  ]);

  out.push(order.status === 404 && field(order, 'status') === 'NOT_FOUND'
    ? check('pay.order', STAGE.pay, 'Payment window opens (razorpay-order)', 'ok', 'Answering.', { latency_ms: order.ms })
    : check('pay.order', STAGE.pay, 'Payment window opens (razorpay-order)', 'fail',
        order.status === 503 ? 'Razorpay keys are not set on the server.' : describe(order), {
          notify: 'now', latency_ms: order.ms,
          hint: order.status === 503
            ? 'npm run supabase -- secrets set RAZORPAY_KEY_ID=... RAZORPAY_KEY_SECRET=... (README, Payments).'
            : supabaseHint(order, 'Supabase -> Edge Functions -> razorpay-order -> Logs.'),
        }));

  out.push(verify.status === 400 && field(verify, 'status') === 'BAD_SIGNATURE'
    ? check('pay.verify', STAGE.pay, 'Payment confirmation (razorpay-verify)', 'ok', 'Answering, and checks signatures.', { latency_ms: verify.ms })
    : check('pay.verify', STAGE.pay, 'Payment confirmation (razorpay-verify)', 'fail',
        verify.status === 503 ? 'Razorpay keys are not set on the server.' : describe(verify), {
          latency_ms: verify.ms,
          hint: supabaseHint(verify, 'Supabase -> Edge Functions -> razorpay-verify -> Logs. Paid runners may see "not verified" (the webhook still confirms them).'),
        }));

  out.push(webhook.status === 401
    ? check('pay.webhook', STAGE.pay, 'Razorpay webhook receiver', 'ok', 'Answering, and checks signatures.', { latency_ms: webhook.ms })
    : check('pay.webhook', STAGE.pay, 'Razorpay webhook receiver', 'fail',
        webhook.status === 503 ? 'The webhook secret is not set: payments made after closing the tab will not confirm.' : describe(webhook), {
          notify: 'now', latency_ms: webhook.ms,
          hint: webhook.status === 503
            ? 'npm run supabase -- secrets set RAZORPAY_WEBHOOK_SECRET=... (README, Payments step 5).'
            : supabaseHint(webhook, 'Supabase -> Edge Functions -> razorpay-webhook -> Logs.'),
        }));

  const keyId = Deno.env.get('RAZORPAY_KEY_ID') ?? '';
  const secret = Deno.env.get('RAZORPAY_KEY_SECRET') ?? '';
  if (!keyId || !secret) {
    out.push(check('pay.razorpay', STAGE.pay, 'Razorpay account', onlinePayment ? 'fail' : 'skip',
      onlinePayment ? 'Online payment is on, but the Razorpay keys are not set.' : 'Online payment is off.', { notify: 'now' }));
    return out;
  }

  const account = await razorpayGet('/orders?count=1', keyId, secret);
  const live = keyId.startsWith('rzp_live_');
  if (account.status !== 200) {
    out.push(check('pay.razorpay', STAGE.pay, 'Razorpay account', 'fail',
      account.status === 401 ? 'Razorpay rejected the API keys (rotated or revoked?).' : `Razorpay: ${describe(account)}`, {
        notify: 'now', latency_ms: account.ms,
        hint: account.status === 401 ? 'Razorpay -> Account & Settings -> API Keys; then set the new pair (README, Payments).' : 'status.razorpay.com',
      }));
    return out;
  }
  out.push(check('pay.razorpay', STAGE.pay, 'Razorpay account', live || !onlinePayment ? 'ok' : 'warn',
    live ? 'Live keys accepted.' : 'TEST keys: runners cannot pay for real.', {
      latency_ms: account.ms, notify: 'now',
      hint: live ? undefined : 'Set the live key pair (README, Payments -> Going live).',
    }));

  out.push(await reconcile(keyId, secret));
  return out;
}

/**
 * Money in, entry confirmed. Every payment Razorpay captured (or only
 * authorised) in the last six hours, for an order this site created, must have
 * settled its entry -- or be on the refund list. Orders the site did not
 * create (payment links and the like on the same account) are left alone.
 */
async function reconcile(keyId: string, secret: string): Promise<Check> {
  const label = 'Every payment received is recorded';
  const now = Math.floor(Date.now() / 1000);
  const list = await razorpayGet(`/payments?from=${now - 6 * 3600}&to=${now - 180}&count=100`, keyId, secret);
  if (list.status !== 200) {
    return check('pay.reconcile', STAGE.pay, label, 'warn', `Could not list payments: ${describe(list)}`);
  }
  const items = ((field(list, 'items') ?? []) as {
    id: string; order_id: string | null; amount: number; status: string; created_at: number; method?: string;
  }[]).filter((p) => (p.status === 'captured' || p.status === 'authorized') && p.order_id);

  if (!items.length) {
    return check('pay.reconcile', STAGE.pay, label, 'ok', 'No payments in the last six hours to match.');
  }

  const { data, error } = await serviceClient()
    .from('payments')
    .select('razorpay_order_id, status, registration_id, group_id')
    .in('razorpay_order_id', items.map((p) => p.order_id as string));
  if (error) {
    return check('pay.reconcile', STAGE.pay, label, 'warn', `Could not read the payments table: ${error.message}`);
  }
  const ours = new Map((data ?? []).map((r) => [r.razorpay_order_id as string, r]));
  const settled = new Set(['PAID', 'REFUNDED', 'REFUND_REQUIRED']);

  const missing = items.filter((p) => {
    const row = ours.get(p.order_id as string);
    return row && !settled.has(String(row.status));
  });
  const foreign = items.filter((p) => !ours.has(p.order_id as string)).length;

  if (missing.length) {
    const lines = missing.slice(0, 5).map((p) => {
      const row = ours.get(p.order_id as string)!;
      return `Rs ${p.amount / 100} at ${ist(new Date(p.created_at * 1000).toISOString())} (${p.id}, ${p.status}, entry ${row.registration_id ?? `group ${row.group_id}`})`;
    });
    return check('pay.reconcile', STAGE.pay, label, 'fail',
      `${missing.length} payment(s) reached Razorpay but did not confirm the entry: ${lines.join('; ')}.`, {
        notify: 'now',
        hint: 'Admin -> Registrations: find the entry and mark it paid (or refund from Razorpay). Then look at the razorpay-webhook logs.',
        data: { payments: missing.map((p) => p.id) },
      });
  }
  return check('pay.reconcile', STAGE.pay, label, 'ok',
    `${items.length - foreign} payment(s) in six hours, all confirmed.${foreign ? ` ${foreign} for orders the site did not create, ignored.` : ''}`);
}

/* ── Email provider, admin login ────────────────────────────────────────── */

async function emailProviderCheck(): Promise<Check> {
  const key = Deno.env.get('RESEND_API_KEY');
  const from = Deno.env.get('MAIL_FROM') ?? '';
  const label = 'Email provider (Resend) and sending domain';
  if (!key) {
    return check('email.provider', STAGE.email, label, 'fail', 'RESEND_API_KEY is not set: no emails can go out.', {
      notify: 'now', hint: 'README, Email.',
    });
  }
  const domain = (/@([^>\s]+)/.exec(from)?.[1] ?? '').toLowerCase();
  const res = await probe('https://api.resend.com/domains', { headers: { Authorization: `Bearer ${key}` } });
  if (res.status === 401 || res.status === 403) {
    // A sending-only key cannot list domains; the email queue check still covers delivery.
    return check('email.provider', STAGE.email, label, 'skip', 'The key can only send, so the domain was not checked here.');
  }
  if (res.status !== 200) {
    return check('email.provider', STAGE.email, label, 'warn', `Resend: ${describe(res)}`, { hint: 'resend-status.com' });
  }
  const domains = (field(res, 'data') ?? []) as { name: string; status: string }[];
  const match = domains.find((d) => d.name.toLowerCase() === domain);
  if (!match) {
    return check('email.provider', STAGE.email, label, 'warn',
      `MAIL_FROM sends from ${domain || '(none)'}, which is not a domain in this Resend account.`, {
        hint: 'Resend -> Domains, and MAIL_FROM in the Supabase secrets.',
      });
  }
  return match.status === 'verified'
    ? check('email.provider', STAGE.email, label, 'ok', `${match.name} is verified.`, { latency_ms: res.ms })
    : check('email.provider', STAGE.email, label, 'fail', `${match.name} is "${match.status}", not verified: emails will not send.`, {
        notify: 'now', hint: 'Resend -> Domains -> the DNS records.',
      });
}

async function adminLoginCheck(ctx: Ctx): Promise<Check> {
  const res = await probe(`${ctx.supabaseUrl}/auth/v1/health`, { headers: { apikey: ctx.anon } });
  return res.status === 200
    ? check('admin.auth', STAGE.admin, 'Admin and team login service', 'ok', 'Answering.', { latency_ms: res.ms })
    : check('admin.auth', STAGE.admin, 'Admin and team login service', 'fail', describe(res), {
        latency_ms: res.ms, hint: supabaseHint(res, 'Nobody can sign in to /admin.'),
      });
}

/* ── Email alerts ───────────────────────────────────────────────────────── */

function ist(iso?: string | null): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true,
  }).format(new Date(iso));
}

function duration(fromIso?: string | null): string {
  if (!fromIso) return '';
  const minutes = Math.max(1, Math.round((Date.now() - new Date(fromIso).getTime()) / 60_000));
  return minutes < 90 ? `${minutes} min` : `${Math.round(minutes / 6) / 10} h`;
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function composeAlert(run: RunResult, siteUrl: string) {
  const open = [...run.problems, ...run.reminders];
  const anyFail = open.some((a) => a.status === 'fail');
  const names = (items: AlertItem[]) =>
    items.slice(0, 2).map((a) => a.label).join(', ') + (items.length > 2 ? ` +${items.length - 2} more` : '');
  const subject = open.length
    ? `${anyFail ? 'GODA site problem' : 'GODA site warning'}: ${names(open)}`
    : `GODA site fixed: ${names(run.recovered)}`;

  const adminUrl = `${new URL(siteUrl).origin}/admin`;
  const textParts: string[] = [];
  const htmlParts: string[] = [];

  const section = (title: string, items: AlertItem[], line: (a: AlertItem) => string[]) => {
    if (!items.length) return;
    textParts.push(title.toUpperCase());
    htmlParts.push(`<h3 style="margin:18px 0 6px;font-size:15px">${escapeHtml(title)}</h3>`);
    for (const a of items) {
      const lines = line(a);
      textParts.push(`* ${a.stage} > ${a.label}`, ...lines.map((l) => `  ${l}`), '');
      htmlParts.push(
        `<div style="margin:0 0 10px;padding:10px 12px;border-left:4px solid ${a.status === 'fail' ? '#C0392B' : a.status === 'warn' ? '#C8622A' : '#2F5D33'};background:#f6f6f6">`
        + `<div style="font-weight:600">${escapeHtml(a.stage)} &rsaquo; ${escapeHtml(a.label)}</div>`
        + lines.map((l) => `<div style="margin-top:3px">${escapeHtml(l)}</div>`).join('')
        + '</div>',
      );
    }
  };

  section('Problem', run.problems, (a) => [
    a.detail ?? '',
    a.since ? `Since ${ist(a.since)} (${duration(a.since)}).` : '',
    a.hint ? `What to do: ${a.hint}` : '',
  ].filter(Boolean));
  section('Still failing (hourly reminder)', run.reminders, (a) => [
    a.detail ?? '',
    a.since ? `Failing since ${ist(a.since)} (${duration(a.since)}).` : '',
    a.hint ? `What to do: ${a.hint}` : '',
  ].filter(Boolean));
  section('Fixed', run.recovered, (a) => [
    a.since ? `Was ${a.was === 'fail' ? 'failing' : 'warning'} from ${ist(a.since)} (${duration(a.since)}).` : 'Working again.',
    a.previous_detail ? `It said: ${a.previous_detail}` : '',
    a.detail ? `Now: ${a.detail}` : '',
  ].filter(Boolean));

  const others = run.failing.filter((f) => !open.some((o) => o.id === f.id));
  if (others.length) {
    section('Also not green (already reported)', others, (a) => [a.detail ?? ''].filter(Boolean));
  }

  const summary = `All checks now: ${run.counts.ok} OK, ${run.counts.warn} warning, ${run.counts.fail} failing.`;
  textParts.push(summary, `Admin -> Health: ${adminUrl}`, `Checked ${ist(new Date().toISOString())} IST.`);
  htmlParts.push(
    `<p style="margin-top:16px">${escapeHtml(summary)}</p>`,
    `<p><a href="${escapeHtml(adminUrl)}">Open Admin &rarr; Health</a> &middot; checked ${escapeHtml(ist(new Date().toISOString()))} IST</p>`,
  );

  return {
    subject,
    text: textParts.join('\n'),
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#2B2B2B;max-width:640px">${htmlParts.join('')}</div>`,
  };
}

/** "GODA Trail Run <noreply@contact.example.in>" -> "GODA Site Monitor <noreply@contact.example.in>". */
function alertSender(mailFrom: string | undefined): string | null {
  if (!mailFrom) return null;
  const address = /<([^>]+)>/.exec(mailFrom)?.[1] ?? mailFrom.trim();
  return /@/.test(address) ? `GODA Site Monitor <${address}>` : null;
}

/* ── The run ────────────────────────────────────────────────────────────── */

async function safely(name: string, stage: string, fn: () => Promise<Check[]>): Promise<Check[]> {
  try {
    return await fn();
  } catch (err) {
    return [check(`${name}.error`, stage, `${stage} checks`, 'fail', `The check itself crashed: ${(err as Error).message}`)];
  }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

  const started = new Date();
  let admin: ReturnType<typeof serviceClient>;
  let settings: { token: string; site_url: string; enabled: boolean } | null = null;
  try {
    admin = serviceClient();
    const { data, error } = await admin.from('health_settings').select('token, site_url, enabled').eq('id', 1).maybeSingle();
    if (error) throw new Error(error.message);
    settings = data;
  } catch (err) {
    return json({ error: `Could not read health_settings: ${(err as Error).message}` }, 503);
  }

  const token = req.headers.get('x-health-token') ?? '';
  if (!settings || !token || !safeEqual(token, settings.token)) {
    return json({ error: 'Unauthorized' }, 401);
  }

  let body: { source?: string; test_alert?: boolean } = {};
  try { body = await req.json(); } catch { /* empty body is fine */ }
  const source = typeof body.source === 'string' ? body.source.slice(0, 20) : 'cron';

  const supabaseUrl = env('SUPABASE_URL');
  const anon = env('SUPABASE_ANON_KEY');
  const publicHeaders = {
    apikey: anon, Authorization: `Bearer ${anon}`, 'Content-Type': 'application/json', 'x-client-info': 'goda-health-check',
  };
  const ctx: Ctx = {
    supabaseUrl,
    anon,
    siteUrl: settings.site_url,
    rest: (path, init = {}) => probe(`${supabaseUrl}/rest/v1/${path}`, { ...init, headers: { ...publicHeaders, ...(init.headers ?? {}) } }),
    rpc: (fn, args) => probe(`${supabaseUrl}/rest/v1/rpc/${fn}`, { method: 'POST', headers: publicHeaders, body: JSON.stringify(args) }),
    fn: (name, payload, headers = {}) =>
      probe(`${supabaseUrl}/functions/v1/${name}`, { method: 'POST', headers: { ...publicHeaders, ...headers }, body: payload }),
  };

  // Online payment on? Read with the service role, so this works even if the anon read fails.
  const { data: eventRow } = await admin.from('events').select('online_payment_enabled').eq('is_current', true).maybeSingle();
  const onlinePayment = eventRow?.online_payment_enabled !== false;

  const race: RaceData = { event: null, categories: [] };
  const [site, raceInfo, payment, emailProvider, login] = await Promise.all([
    safely('site', STAGE.site, () => websiteChecks(ctx)),
    safely('race', STAGE.race, async () => [...await raceChecks(ctx, race), ...await formChecks(ctx, race)]),
    safely('pay', STAGE.pay, () => paymentChecks(ctx, onlinePayment)),
    safely('email', STAGE.email, async () => [await emailProviderCheck()]),
    safely('admin', STAGE.admin, async () => [await adminLoginCheck(ctx)]),
  ]);

  let dbChecks: Check[] = [];
  const db = await admin.rpc('health_db_checks');
  if (db.error) {
    dbChecks = [check('db.checks', 'Background jobs', 'Database checks', 'fail',
      `Could not run the database's own checks: ${db.error.message}`, { hint: 'health_db_checks() is in migration 0034.' })];
  } else {
    dbChecks = (db.data ?? []) as Check[];
  }

  const checks = [...site, ...raceInfo, ...payment, ...emailProvider, ...login, ...dbChecks];

  // Tell the database where this function lives, who alerts come from, and
  // the key the watchdog needs. Changes nothing when nothing changed.
  const mailFrom = Deno.env.get('MAIL_FROM');
  const resendKey = Deno.env.get('RESEND_API_KEY') ?? '';
  await admin.rpc('health_sync_settings', {
    p_function_url: `${supabaseUrl}/functions/v1/health-check`,
    p_alert_from: alertSender(mailFrom),
    p_resend_key: resendKey,
  });

  const recorded = await admin.rpc('record_health_run', { p_source: source, p_started_at: started.toISOString(), p_checks: checks });
  if (recorded.error) {
    return json({ error: `Could not store the run: ${recorded.error.message}`, checks }, 500);
  }
  const run = recorded.data as RunResult;

  let emailed: string | null = null;
  const sender = run.from ?? alertSender(mailFrom);
  const wantAlert = !run.muted && (run.problems.length + run.reminders.length + run.recovered.length > 0);
  const wantTest = body.test_alert === true;

  if ((wantAlert || wantTest) && resendKey && sender && run.recipients.length) {
    const mail = wantAlert
      ? composeAlert(run, settings.site_url)
      : {
          subject: 'GODA site monitor: test alert',
          text: `This is a test. Health alerts for the GODA site will reach this address.\n\nRight now: ${run.counts.ok} checks OK, ${run.counts.warn} warning, ${run.counts.fail} failing.\nAdmin -> Health: ${new URL(settings.site_url).origin}/admin`,
          html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#2B2B2B"><p>This is a test. Health alerts for the GODA site will reach this address.</p><p>Right now: ${run.counts.ok} checks OK, ${run.counts.warn} warning, ${run.counts.fail} failing.</p><p><a href="${escapeHtml(new URL(settings.site_url).origin)}/admin">Open Admin &rarr; Health</a></p></div>`,
        };
    const result = await sendEmail(resendKey, {
      from: sender,
      to: run.recipients,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      tags: [{ name: 'category', value: 'health_alert' }],
    }, `health-run-${run.run_id}${wantTest && !wantAlert ? '-test' : ''}`);
    await admin.rpc('health_record_alert', {
      p_kind: wantAlert ? (run.problems.length || run.reminders.length ? 'problem' : 'recovered') : 'test',
      p_subject: mail.subject,
      p_body: mail.text,
      p_recipients: run.recipients,
      p_sent: result.ok,
      p_error: result.ok ? null : `${result.name}: ${result.message}`,
      p_provider_id: result.ok ? result.id : null,
    });
    emailed = result.ok ? mail.subject : `failed: ${result.message}`;
  } else if (wantAlert) {
    await admin.rpc('health_record_alert', {
      p_kind: 'problem', p_subject: 'Not sent', p_body: JSON.stringify({ problems: run.problems, recovered: run.recovered }),
      p_recipients: run.recipients, p_sent: false,
      p_error: !resendKey ? 'RESEND_API_KEY is not set' : !sender ? 'No sender (MAIL_FROM)' : 'No recipients',
    });
  }

  return json({
    run_id: run.run_id,
    ms: Date.now() - started.getTime(),
    counts: run.counts,
    failing: run.failing.map((f) => `${f.status}: ${f.stage} > ${f.label} - ${f.detail ?? ''}`),
    emailed,
  });
});
