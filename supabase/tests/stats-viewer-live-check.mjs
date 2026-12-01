// Post-deploy check of a stats viewer login against the LIVE project.
//
//   VIEWER_EMAIL=akash@example.com VIEWER_PASSWORD='...' node supabase/tests/stats-viewer-live-check.mjs
//
// Run it after migration 0022 is applied and a viewer has been added (README,
// "Stats viewers"). It proves, through the real API and the real policies,
// what run-db-tests.sh can only show on a local copy:
//
//   * a visitor who is not signed in cannot call get_reg_stats or
//     list_registrations_basic
//   * the viewer gets totals and nothing else
//   * the viewer's runner list (0023) has only the agreed columns, and every
//     phone and email in it is masked
//   * list_runners() (0031) returns exactly what this viewer's switches in
//     Admin -> Team allow: phone and email masked unless switched on, every
//     other personal detail empty unless switched on, never a date of birth
//   * the viewer cannot list or change team access (the change attempt is
//     aimed at a login that does not exist, so it is harmless either way)
//   * the viewer reads no rows from registrations, registration_groups, coupons
//   * is_admin() is false for the viewer
//   * send-bulk-email refuses the viewer with 403
//
// Run it after 0023 is applied; before that the runner-list checks fail with
// "Could not find the function". The 0031 checks are skipped, with a note,
// until 0031 is applied.
//
// Read-only. The send-bulk-email call has no subject or body, so even if the
// account were wrongly an admin the function would stop at validation (400)
// and send nothing. Reads VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY from the
// environment or from .env. EVENT_ID is optional; the current event is used.

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

function loadDotEnv() {
  try {
    const text = readFileSync(new URL('../../.env', import.meta.url), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) {
        process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
      }
    }
  } catch {
    // No .env: rely on the environment.
  }
}

loadDotEnv();

const url = process.env.VITE_SUPABASE_URL;
const anonKey = process.env.VITE_SUPABASE_ANON_KEY;
const email = process.env.VIEWER_EMAIL;
const password = process.env.VIEWER_PASSWORD;

if (!url || !anonKey || !email || !password) {
  console.error('Needs VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VIEWER_EMAIL and VIEWER_PASSWORD.');
  process.exit(2);
}

const options = { auth: { persistSession: false, autoRefreshToken: false } };
let failures = 0;

function check(passed, label, detail = '') {
  if (passed) {
    console.log(`ok - ${label}`);
  } else {
    failures += 1;
    console.log(`FAIL - ${label}${detail ? ` (${detail})` : ''}`);
  }
}

const sameKeys = (obj, keys) =>
  obj && typeof obj === 'object' && JSON.stringify(Object.keys(obj).sort()) === JSON.stringify([...keys].sort());

// ── Not signed in ───────────────────────────────────────────────────────────
const anon = createClient(url, anonKey, options);

let eventId = process.env.EVENT_ID;
if (!eventId) {
  const { data } = await anon.from('events').select('id').eq('is_current', true).maybeSingle();
  eventId = data?.id || 'goda-2026';
}
console.log(`Event: ${eventId}`);

{
  const { data, error } = await anon.rpc('get_reg_stats', { p_event_id: eventId });
  check(Boolean(error) && !data, 'anon: get_reg_stats errors', error ? '' : 'it returned data');
}
{
  const { data, error } = await anon.rpc('list_registrations_basic', { p_event_id: eventId });
  check(Boolean(error) && !data, 'anon: list_registrations_basic errors', error ? '' : 'it returned data');
}
{
  const { data, error } = await anon.rpc('list_runners', { p_event_id: eventId });
  check(Boolean(error) && !data, 'anon: list_runners errors', error ? '' : 'it returned data');
}

const RUNNER_COLUMNS = [
  'name', 'category', 'entry_type', 'group_name', 'payment_status', 'amount_paid', 'coupon_code',
  'razorpay_payment_id', 'registered_at', 'bib', 'tshirt_size', 'city', 'phone_masked', 'email_masked',
];
// list_runners() (0031). Personal details beyond phone and email are null
// unless the viewer's switch for their group is on.
const RUNNER_COLUMNS_0031 = [
  'name', 'category', 'entry_type', 'group_name', 'payment_status', 'amount_paid', 'coupon_code',
  'razorpay_payment_id', 'registered_at', 'bib', 'tshirt_size', 'city', 'phone', 'email',
  'emergency_contact_name', 'emergency_contact_number', 'blood_group', 'has_medical_condition',
  'allergies', 'age', 'gender', 'state', 'pincode', 'club_name', 'paid_entry',
];
const DETAIL_FIELDS = {
  emergency_contact: ['emergency_contact_name', 'emergency_contact_number'],
  medical: ['blood_group', 'has_medical_condition', 'allergies'],
  age_gender: ['age', 'gender'],
  address_club: ['state', 'pincode', 'club_name'],
};
// '******3210' or '******' (number too short to show any of it).
const MASKED_PHONE = /^\*{6}(\d{4})?$/;
// At most 2 characters of the name, then ***, then the domain if there is one.
const MASKED_EMAIL = /^[^@*]{0,2}\*{3}(@[^@]*)?$/;

// ── Signed in as the viewer ─────────────────────────────────────────────────
const viewer = createClient(url, anonKey, options);
const { data: signIn, error: signInError } = await viewer.auth.signInWithPassword({ email, password });
if (signInError) {
  console.error(`Could not sign in as ${email}: ${signInError.message}`);
  failures += 1;
} else try {
  {
    const { data, error } = await viewer.rpc('can_view_stats');
    check(!error && data === true, 'viewer: can_view_stats() is true',
      error?.message || `got ${data}; is the stats_viewers row there and active?`);
  }
  {
    const { data, error } = await viewer.rpc('is_admin');
    check(!error && data === false, 'viewer: is_admin() is false', error?.message || `got ${data}`);
  }
  {
    const { data, error } = await viewer.rpc('get_reg_stats', { p_event_id: eventId });
    const ok = !error
      && sameKeys(data, ['event_id', 'generated_at', 'breakdown', 'daily'])
      && Array.isArray(data.breakdown) && Array.isArray(data.daily)
      && data.breakdown.every((r) => sameKeys(r, ['coupon_code', 'category', 'payment_status', 'count']))
      && data.daily.every((r) => sameKeys(r, ['day', 'payment_status', 'count']));
    const total = ok ? data.breakdown.reduce((n, r) => n + r.count, 0) : 0;
    check(ok, `viewer: gets totals only (${total} entries across ${ok ? data.breakdown.length : 0} rows)`,
      error?.message || 'unexpected shape');
  }

  {
    const { data, error } = await viewer.rpc('list_registrations_basic', { p_event_id: eventId });
    const rows = Array.isArray(data) ? data : [];
    check(!error && Array.isArray(data) && rows.every((r) => sameKeys(r, RUNNER_COLUMNS)),
      `viewer: runner list has only the agreed columns (${rows.length} entries)`, error?.message || 'unexpected columns');
    const badPhone = rows.filter((r) => r.phone_masked != null && !MASKED_PHONE.test(r.phone_masked));
    check(!error && badPhone.length === 0, 'viewer: every phone in the runner list is masked to its last 4',
      `${badPhone.length} row(s) not masked`);
    const badEmail = rows.filter((r) => r.email_masked != null && !MASKED_EMAIL.test(r.email_masked));
    check(!error && badEmail.length === 0, 'viewer: every email in the runner list is masked',
      `${badEmail.length} row(s) not masked`);
  }

  // ── 0031: what this viewer's switches allow, and nothing more ──
  {
    const { data: access, error } = await viewer.rpc('get_runner_access');
    if (error && (error.code === 'PGRST202' || /Could not find the function/i.test(error.message || ''))) {
      console.log('skip - 0031 not applied yet: list_runners() switch checks');
    } else {
      check(!error && access?.role === 'viewer', 'viewer: get_runner_access() answers as a viewer',
        error?.message || JSON.stringify(access));
      const on = Object.entries(access || {}).filter(([k, v]) => k !== 'role' && v === true).map(([k]) => k);
      console.log(`  switched on for this login: ${on.length ? on.join(', ') : 'nothing'}`);

      const { data, error: listError } = await viewer.rpc('list_runners', { p_event_id: eventId });
      const rows = Array.isArray(data) ? data : [];
      check(!listError && rows.every((r) => sameKeys(r, RUNNER_COLUMNS_0031)),
        `viewer: list_runners() has the 0031 columns and no date of birth (${rows.length} entries)`,
        listError?.message || 'unexpected columns');

      const phoneOk = (r) => r.phone == null || (access.phone ? !MASKED_PHONE.test(r.phone) : MASKED_PHONE.test(r.phone));
      const emailOk = (r) => r.email == null || (access.email ? !MASKED_EMAIL.test(r.email) : MASKED_EMAIL.test(r.email));
      check(rows.every(phoneOk), `viewer: phones are ${access.phone ? 'full' : 'masked to the last 4'}, as switched`,
        `${rows.filter((r) => !phoneOk(r)).length} row(s) differ`);
      check(rows.every(emailOk), `viewer: emails are ${access.email ? 'full' : 'masked'}, as switched`,
        `${rows.filter((r) => !emailOk(r)).length} row(s) differ`);

      for (const [group, fields] of Object.entries(DETAIL_FIELDS)) {
        if (access[group]) continue;
        const leaked = rows.filter((r) => fields.some((f) => r[f] != null));
        check(leaked.length === 0, `viewer: ${group.replace('_', ' ')} is switched off and not sent`,
          `${leaked.length} row(s) carry it`);
      }
    }
  }
  {
    const { data, error } = await viewer.rpc('list_stats_viewers');
    check(error?.code === '42501' && !data, 'viewer: cannot list team access',
      error ? `got ${error.code}: ${error.message}` : 'it returned data');
  }
  {
    // Aimed at a login that does not exist, so it changes nothing even if the
    // admin check were missing: that would answer "not a viewer" (P0002)
    // instead of the 42501 refusal this expects.
    const { error } = await viewer.rpc('set_stats_viewer_access', {
      p_user_id: '00000000-0000-0000-0000-000000000000', p_show_medical: true,
    });
    check(error?.code === '42501', 'viewer: cannot change team access',
      error ? `got ${error.code}: ${error.message}` : 'the call was accepted');
  }

  for (const table of ['registrations', 'registration_groups', 'coupons']) {
    const { data, error } = await viewer.from(table).select('*').limit(5);
    check(!error && Array.isArray(data) && data.length === 0, `viewer: select on ${table} returns []`,
      error ? error.message : `${data.length} row(s) came back`);
  }

  {
    const res = await fetch(`${url}/functions/v1/send-bulk-email`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${signIn.session.access_token}`,
        apikey: anonKey,
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    check(res.status === 403, 'viewer: send-bulk-email answers 403', `got ${res.status}`);
  }
} finally {
  await viewer.auth.signOut();
}

console.log(failures ? `${failures} check(s) failed.` : 'All live checks passed.');
// exitCode, not process.exit(): exiting while fetch's sockets are still
// closing crashes Node on Windows (libuv assertion, exit 127).
process.exitCode = failures ? 1 : 0;
