import { browserClientId } from '../clientId';

/**
 * Errors from visitors' browsers (migration 0034), for Admin -> Health and the
 * five-minute health check, which emails when a new one appears.
 *
 *   js        an uncaught error
 *   promise   an unhandled promise rejection
 *   react     a crash inside a component (ErrorBoundary)
 *   chunk     part of the site's code failed to load, usually a tab left open
 *             across a deploy (the page reloads itself once)
 *   api       Supabase answered 402 (project restricted, as on 7 Dec) or 5xx
 *   network   a request to Supabase never got an answer
 *   resource  one of our scripts, stylesheets or photos failed to load
 *   data      a page could not load what it needs (the race, its categories)
 *
 * Reporting must never get in anyone's way: everything here is
 * fire-and-forget and swallows its own errors. It posts with a plain fetch,
 * not the Supabase client, so a report that fails is never itself reported.
 * When the network is the problem, reports wait in this browser (as the
 * registration log does, 0028) and go out on the next visit, stamped with
 * when they happened, so the health check can tell old news from new.
 */

const QUEUE_KEY = 'goda-site-error-queue';
const MAX_QUEUED = 20;
const MAX_QUEUE_AGE_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_PER_PAGE = 30;        // reports per page load
const MAX_SAME_ERROR = 3;       // the same error, per page load

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
// Vercel exposes the deployed commit to Vite builds; empty in local builds.
const RELEASE = (import.meta.env.VITE_VERCEL_GIT_COMMIT_SHA || '').slice(0, 7) || null;

/** Not worth anyone's time: browser quirks, extensions, other sites' scripts. */
const NOISE = [
  /ResizeObserver loop/i,
  /^Script error\.?$/i,
  /chrome-extension:|moz-extension:|safari-(web-)?extension:/i,
  /Non-Error promise rejection captured/i,
  /\bAbortError\b|signal is aborted/i,
];

const CHUNK_ERROR = /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload CSS|ChunkLoadError|Loading chunk [\w-]+ failed/i;

let sentThisPage = 0;
const seen = new Map();

const readQueue = () => {
  try {
    const list = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    if (!Array.isArray(list)) return [];
    const cutoff = Date.now() - MAX_QUEUE_AGE_MS;
    return list.filter(e => e && Date.parse(e.client_at) > cutoff);
  } catch {
    return [];
  }
};

const writeQueue = (list) => {
  try {
    if (list.length === 0) localStorage.removeItem(QUEUE_KEY);
    else localStorage.setItem(QUEUE_KEY, JSON.stringify(list.slice(-MAX_QUEUED)));
  } catch { /* storage full or blocked: the report is lost, nothing else */ }
};

async function send(entry) {
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/log_site_error`, {
      method: 'POST',
      headers: { apikey: ANON_KEY, Authorization: `Bearer ${ANON_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p: entry }),
      keepalive: true,
    });
    // The database being down is usually the very thing being reported: keep it for later.
    return res.status === 402 || res.status >= 500 ? 'retry' : 'sent';
  } catch {
    return 'retry';
  }
}

let flushing = false;

/** Send anything an earlier page could not. Safe to call any time. */
export async function flushSiteErrors() {
  if (flushing || !SUPABASE_URL || !ANON_KEY) return;
  const queued = readQueue();
  if (queued.length === 0) return;
  flushing = true;
  try {
    const left = [];
    for (const entry of queued) {
      if (left.length > 0) { left.push(entry); continue; }
      if ((await send(entry)) === 'retry') left.push(entry);
    }
    writeQueue(left);
  } finally {
    flushing = false;
  }
}

const shortUrl = (url) => {
  try {
    const u = new URL(url, window.location.href);
    return u.origin === window.location.origin ? u.pathname : `${u.host}${u.pathname}`;
  } catch {
    return String(url).split('?')[0];
  }
};

/** Record one error. Returns at once; nothing to await or catch. */
export function reportSiteError({ kind, message, stack, source, statusCode, context } = {}) {
  try {
    if (!SUPABASE_URL || !ANON_KEY) return;
    const text = String(message ?? '').trim();
    if (!text) return;
    if (NOISE.some(re => re.test(text) || (stack && re.test(stack)) || (source && re.test(source)))) return;

    const key = `${kind}|${text.slice(0, 160)}`;
    const count = (seen.get(key) || 0) + 1;
    seen.set(key, count);
    if (count > MAX_SAME_ERROR || sentThisPage >= MAX_PER_PAGE) return;
    sentThisPage += 1;

    const entry = {
      kind,
      message: text.slice(0, 500),
      stack: stack ? String(stack).slice(0, 4000) : null,
      source: source ? String(source).slice(0, 300) : null,
      page: window.location.pathname,
      release: RELEASE,
      status_code: Number.isInteger(statusCode) ? statusCode : null,
      client_id: browserClientId(),
      client_at: new Date().toISOString(),
      user_agent: navigator.userAgent,
      context: {
        ...(context || {}),
        online: navigator.onLine,
        screen: `${window.innerWidth}x${window.innerHeight}`,
      },
    };

    (async () => {
      const result = await send(entry);
      if (result === 'retry') writeQueue([...readQueue(), entry]);
      else flushSiteErrors();
    })();
  } catch (err) {
    console.warn('Could not report a site error', err);
  }
}

export const isChunkError = (err) => CHUNK_ERROR.test(String(err?.message ?? err ?? ''));

/**
 * After a deploy, a tab opened before it asks for code files that no longer
 * exist, and the page it was moving to never appears. One reload fetches the
 * new version. Never twice in a minute, so a real outage cannot loop.
 */
export function reloadOnceForNewVersion() {
  try {
    const last = Number(sessionStorage.getItem('goda-chunk-reload') || 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem('goda-chunk-reload', String(Date.now()));
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

const OWN_MEDIA = /\.supabase\.co\//;
const LOADABLE = new Set(['SCRIPT', 'LINK', 'IMG', 'VIDEO', 'SOURCE']);

/** Catch what nothing else catches, site-wide. Call once, before the first render. */
export function initErrorReporting() {
  if (typeof window === 'undefined' || initErrorReporting.done) return;
  initErrorReporting.done = true;

  // Capture phase, so failed scripts, stylesheets and photos (which do not
  // bubble) are seen as well as uncaught errors.
  window.addEventListener('error', (event) => {
    const target = event.target;
    if (target && target !== window && LOADABLE.has(target.tagName)) {
      const url = target.currentSrc || target.src || target.href || '';
      if (!url || !(url.startsWith(window.location.origin) || OWN_MEDIA.test(url))) return;
      const where = shortUrl(url);
      reportSiteError({ kind: 'resource', message: `${target.tagName.toLowerCase()} did not load: ${where}`, source: where });
      return;
    }

    const err = event.error;
    const message = err?.message || event.message;
    if (isChunkError(err || message)) {
      reportSiteError({ kind: 'chunk', message, stack: err?.stack });
      reloadOnceForNewVersion();
      return;
    }
    // Another site's script (payment, ads): not ours to fix.
    if (event.filename && !event.filename.startsWith(window.location.origin)) return;
    reportSiteError({
      kind: 'js',
      message,
      stack: err?.stack,
      source: event.filename ? `${shortUrl(event.filename)}:${event.lineno}:${event.colno}` : null,
    });
  }, true);

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    let message = reason?.message;
    if (!message) {
      try { message = typeof reason === 'string' ? reason : JSON.stringify(reason); } catch { message = String(reason); }
    }
    if (isChunkError(reason)) {
      reportSiteError({ kind: 'chunk', message, stack: reason?.stack });
      reloadOnceForNewVersion();
      return;
    }
    reportSiteError({ kind: 'promise', message, stack: reason?.stack });
  });

  // Vite's own signal that a lazily loaded part of the site failed to load.
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault?.();
    reportSiteError({ kind: 'chunk', message: event.payload?.message || 'A part of the site failed to load', stack: event.payload?.stack });
    reloadOnceForNewVersion();
  });

  window.addEventListener('online', () => { flushSiteErrors(); });
  flushSiteErrors();
}
