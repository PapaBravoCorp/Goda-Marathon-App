import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  RefreshCw, Play, AlertCircle, AlertTriangle, CheckCircle, ChevronDown, ChevronUp, BellOff, Bell, Mail,
} from 'lucide-react';
import { getHealthStatus, runHealthChecksNow, updateHealthSettings, getSiteErrors } from '../../utils/services/health';

/**
 * Admin -> Health (migration 0034).
 *
 * Every five minutes the health-check function walks the runner's path --
 * the site, the race details, photos and course maps, the discount code, both
 * registration forms, payment, confirmation, emails -- and the database checks
 * what it can see itself. A problem is emailed when it starts, every hour while
 * a critical one lasts, and when it is fixed. If the checks themselves stop
 * (Supabase blocking the project, as on 7 Dec), a watchdog inside the database
 * emails instead.
 *
 * Below the checks: errors from visitors' own browsers, grouped, with the
 * stack and device, so a crash can be found and fixed.
 */

const DOT = { ok: '#2F5D33', warn: '#C8622A', fail: '#C0392B', skip: '#8a8a8a' };
const STATUS_WORD = { ok: 'OK', warn: 'Warning', fail: 'Failing', skip: 'Skipped' };

const KIND_LABEL = {
  js: 'Script error',
  promise: 'Unhandled error',
  react: 'Page crashed',
  chunk: 'Code failed to load',
  api: 'Server error',
  network: 'No connection',
  resource: 'File failed to load',
  data: 'Page data missing',
};

const when = (iso) => iso
  ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  : '';

function ago(iso) {
  if (!iso) return '';
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 6) / 10;
  return hours < 48 ? `${hours} h ago` : when(iso);
}

/** "Chrome on Android" from a user agent. */
function device(ua) {
  if (!ua) return '';
  const os = /iPhone|iPad|iPod/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : 'Other';
  const browser = /FBAN|FBAV|Instagram/.test(ua) ? 'in-app browser' : /WhatsApp/.test(ua) ? 'WhatsApp browser'
    : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Edg\//.test(ua) ? 'Edge'
    : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox'
    : /Safari\//.test(ua) ? 'Safari' : 'browser';
  return `${browser} on ${os}`;
}

function Dot({ status }) {
  return (
    <span
      aria-hidden="true"
      style={{ width: 10, height: 10, borderRadius: '50%', background: DOT[status] || DOT.skip, flexShrink: 0, marginTop: 6 }}
    />
  );
}

const worstOf = (checks) =>
  checks.some(c => c.status === 'fail') ? 'fail' : checks.some(c => c.status === 'warn') ? 'warn' : 'ok';

/** Opens by itself when something in it is not OK (the parent keys it on that). */
function Stage({ name, checks }) {
  const worst = worstOf(checks);
  const [open, setOpen] = useState(worst !== 'ok');
  const shown = checks.filter(c => c.status !== 'skip').length;

  return (
    <div className="admin-email-log-item">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        style={{ all: 'unset', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 10, width: '100%' }}
      >
        <Dot status={worst} />
        <span className="admin-email-log-subject" style={{ flex: 1 }}>{name}</span>
        <span className="admin-field-hint" style={{ margin: 0 }}>
          {worst === 'ok' ? `${shown} OK` : `${checks.filter(c => c.status === worst).length} ${STATUS_WORD[worst].toLowerCase()}`}
        </span>
        {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
      {open && (
        <div style={{ marginTop: 10, display: 'grid', gap: 10 }}>
          {checks.map(c => (
            <div key={c.id} style={{ display: 'flex', gap: 10, opacity: c.stale ? 0.6 : 1 }}>
              <Dot status={c.status} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600 }}>
                  {c.label}
                  {c.stale && <span className="admin-field-hint" style={{ margin: '0 0 0 6px' }}>(not in the latest run)</span>}
                </div>
                {c.detail && <div className="admin-field-hint" style={{ margin: '2px 0 0' }}>{c.detail}</div>}
                {c.status !== 'ok' && c.status !== 'skip' && (
                  <>
                    <div className="admin-field-hint" style={{ margin: '2px 0 0' }}>
                      {STATUS_WORD[c.status]} since {when(c.since)}{c.alerted ? ' · emailed' : ''}
                    </div>
                    {c.hint && <div style={{ marginTop: 4, fontSize: '0.85rem' }}><strong>What to do:</strong> {c.hint}</div>}
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SiteError({ group }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="admin-email-log-item">
      <div className="admin-email-log-header">
        <span className="admin-email-log-subject" style={{ whiteSpace: 'normal', wordBreak: 'break-word' }}>{group.message}</span>
        <span className={`admin-badge ${group.kind === 'network' ? 'admin-badge-neutral' : 'admin-badge-cancelled'}`}>
          {KIND_LABEL[group.kind] || group.kind}
        </span>
      </div>
      <div className="admin-email-log-meta admin-delivery-meta">
        <span>{group.occurrences} {group.occurrences === 1 ? 'time' : 'times'}</span>
        <span>{group.visitors} {group.visitors === 1 ? 'visitor' : 'visitors'}</span>
        <span>last {ago(group.last_seen)}</span>
        {group.pages?.length > 0 && <span>{group.pages.slice(0, 3).join(', ')}</span>}
        {group.status_code && <span>HTTP {group.status_code}</span>}
        {group.all_late && (
          <span className="admin-badge admin-badge-neutral" title="Every report of this arrived well after it happened: queued in a browser that could not reach the site.">
            Reported late
          </span>
        )}
      </div>
      <div className="admin-delivery-actions">
        <button className="admin-cat-action-btn" onClick={() => setOpen(o => !o)} aria-expanded={open}>
          {open ? <ChevronUp size={12} /> : <ChevronDown size={12} />} {open ? 'Hide details' : 'Details'}
        </button>
      </div>
      {open && (
        <div className="admin-activity-details">
          <dl>
            <dt>First seen</dt><dd>{when(group.first_seen)}</dd>
            <dt>Last seen</dt><dd>{when(group.last_seen)}</dd>
            {group.source && (<><dt>Where</dt><dd>{group.source}</dd></>)}
            {group.user_agent && (<><dt>Device</dt><dd>{device(group.user_agent)} — {group.user_agent}</dd></>)}
            {group.release && (<><dt>Site version</dt><dd>{group.release}</dd></>)}
            {group.stack && (<><dt>Stack</dt><dd style={{ whiteSpace: 'pre-wrap', fontSize: '0.75rem' }}>{group.stack}</dd></>)}
            {group.context && Object.keys(group.context).length > 0 && (
              <><dt>Extra</dt><dd style={{ whiteSpace: 'pre-wrap', fontSize: '0.75rem' }}>{JSON.stringify(group.context, null, 1)}</dd></>
            )}
          </dl>
        </div>
      )}
    </div>
  );
}

export default function HealthPanel() {
  const [status, setStatus] = useState(null);
  const [errors, setErrors] = useState(null);
  const [hours, setHours] = useState(24);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [notice, setNotice] = useState(null);
  const [emails, setEmails] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const timers = useRef([]);

  const load = useCallback(async ({ quiet = false } = {}) => {
    if (!quiet) setIsLoading(true);
    try {
      const [s, e] = await Promise.all([getHealthStatus(), getSiteErrors(hours)]);
      setStatus(s);
      setErrors(e);
      setLoadError('');
      return s;
    } catch (err) {
      setLoadError(err.message || 'Could not load the health checks.');
      return null;
    } finally {
      setIsLoading(false);
    }
  }, [hours]);

  useEffect(() => { load(); }, [load]);

  // Keep it current while it is open on someone's screen.
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) load({ quiet: true }); }, 60_000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  // The saved list, into the box, when it loads or after a save.
  const savedEmails = (status?.settings?.alert_emails || []).join(', ');
  useEffect(() => { setEmails(savedEmails); }, [savedEmails]);

  const runNow = async () => {
    setIsRunning(true);
    setNotice(null);
    const before = status?.last_run?.id ?? 0;
    try {
      await runHealthChecksNow();
      // A run takes a few seconds; look twice.
      for (const wait of [8000, 15000]) {
        await new Promise(resolve => { timers.current.push(setTimeout(resolve, wait)); });
        const s = await load({ quiet: true });
        if ((s?.last_run?.id ?? 0) > before) {
          setNotice({ type: 'success', message: 'Checked just now.' });
          break;
        }
      }
    } catch (err) {
      setNotice({ type: 'error', message: err.message || 'Could not start the checks.' });
    } finally {
      setIsRunning(false);
    }
  };

  const save = async (patch, done) => {
    setIsSaving(true);
    setNotice(null);
    try {
      await updateHealthSettings(patch);
      await load({ quiet: true });
      setNotice({ type: 'success', message: done });
    } catch (err) {
      const message = /INVALID_EMAIL/.test(err.message || '')
        ? `Not an email address: ${err.message.replace(/^.*INVALID_EMAIL:\s*/, '')}`
        : err.message || 'Could not save.';
      setNotice({ type: 'error', message });
    } finally {
      setIsSaving(false);
    }
  };

  const saveEmails = () => {
    const list = emails.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
    save({ alertEmails: list }, list.length ? 'Alert emails saved.' : 'Alerts will go to every admin.');
  };

  const pause = (h) => save({ mutedUntil: new Date(Date.now() + h * 3600_000).toISOString() }, `Alerts paused for ${h} ${h === 1 ? 'hour' : 'hours'}.`);
  const resume = () => save({ unmute: true }, 'Alerts are on.');

  if (isLoading && !status) return <div className="admin-empty-state">Loading health checks…</div>;
  if (loadError && !status) {
    return (
      <div className="glass" style={{ padding: '1.5rem', borderRadius: '14px' }}>
        <div className="admin-save-msg error"><AlertCircle size={16} /> {loadError}</div>
      </div>
    );
  }

  const settings = status?.settings || {};
  const checks = status?.checks || [];
  const lastRun = status?.last_run;
  const failing = checks.filter(c => !c.stale && c.status === 'fail');
  const warning = checks.filter(c => !c.stale && c.status === 'warn');
  const staleMinutes = lastRun ? Math.round((Date.now() - Date.parse(lastRun.finished_at)) / 60000) : null;
  const muted = settings.muted_until && Date.parse(settings.muted_until) > Date.now();

  const stages = [];
  for (const c of checks) {
    let s = stages.find(x => x.name === c.stage);
    if (!s) { s = { name: c.stage, checks: [] }; stages.push(s); }
    s.checks.push(c);
  }

  return (
    <div className="glass" style={{ padding: '1.5rem', borderRadius: '14px' }}>
      <p className="admin-field-hint" style={{ marginTop: 0 }}>
        Every five minutes the site is checked the way a runner uses it: homepage, race details, photos and
        course maps, the discount code, both registration forms, payment, confirmation and emails. Problems are
        emailed when they start, every hour while a critical one lasts, and when they are fixed.
      </p>

      {!lastRun ? (
        <div className="admin-save-msg error"><AlertTriangle size={16} /> <span>No health check has run yet.</span></div>
      ) : staleMinutes > 12 ? (
        <div className="admin-save-msg error">
          <AlertTriangle size={16} />
          <span>
            The checks have not run for {staleMinutes} minutes.{settings.watchdog_note ? ` ${settings.watchdog_note}.` : ''} The
            database&apos;s watchdog emails about this too.
          </span>
        </div>
      ) : failing.length ? (
        <div className="admin-save-msg error">
          <AlertCircle size={16} />
          <span>{failing.length} failing: {failing.map(c => c.label).join(', ')}.</span>
        </div>
      ) : warning.length ? (
        <div className="admin-save-msg error">
          <AlertTriangle size={16} />
          <span>{warning.length} {warning.length === 1 ? 'warning' : 'warnings'}: {warning.map(c => c.label).join(', ')}.</span>
        </div>
      ) : (
        <div className="admin-save-msg success">
          <CheckCircle size={16} /> <span>All {lastRun.ok} checks passing.</span>
        </div>
      )}

      {muted && (
        <div className="admin-save-msg error">
          <BellOff size={16} />
          <span>Alerts are paused until {when(settings.muted_until)}. Checks still run.</span>
        </div>
      )}
      {notice && (
        <div className={`admin-save-msg ${notice.type}`}>
          {notice.type === 'success' ? <CheckCircle size={16} /> : <AlertCircle size={16} />}
          <span>{notice.message}</span>
        </div>
      )}

      <div className="admin-delivery-toolbar">
        <button className="btn btn-outline admin-action-btn" onClick={() => load()} disabled={isLoading} style={{ gap: '6px' }} aria-label="Refresh">
          <RefreshCw size={16} className={isLoading ? 'spin' : ''} />
          <span className="admin-action-label">Refresh</span>
        </button>
        <button className="btn btn-outline admin-action-btn" onClick={runNow} disabled={isRunning} style={{ gap: '6px' }}>
          <Play size={16} className={isRunning ? 'spin' : ''} />
          <span>{isRunning ? 'Checking…' : 'Run checks now'}</span>
        </button>
      </div>
      {lastRun && (
        <p className="admin-field-hint" style={{ margin: '0 0 0.75rem' }}>
          Last check {ago(lastRun.finished_at)} ({lastRun.source === 'manual' ? 'run by hand' : 'scheduled'}, {(lastRun.duration_ms / 1000).toFixed(1)} s):
          {' '}{lastRun.ok} OK, {lastRun.warn} warning, {lastRun.fail} failing.
        </p>
      )}

      <div className="admin-email-log">
        {stages.map(s => <Stage key={`${s.name}-${worstOf(s.checks)}`} name={s.name} checks={s.checks} />)}
      </div>

      {/* ── Visitors' errors ── */}
      <h3 style={{ margin: '2rem 0 0.25rem' }}>Errors visitors hit</h3>
      <p className="admin-field-hint" style={{ marginTop: 0 }}>
        From visitors&apos; own browsers: crashes, server errors, pages that could not load. The same error from many
        people shows once, with how often. &ldquo;Reported late&rdquo; means a browser that could not reach the site
        sent it afterwards.
      </p>
      <div className="admin-chip-row" role="tablist" aria-label="Time range">
        {[[24, 'Last 24 hours'], [168, 'Last 7 days']].map(([h, label]) => (
          <button key={h} role="tab" aria-selected={hours === h} className={`admin-chip ${hours === h ? 'is-on' : ''}`} onClick={() => setHours(h)}>
            {label}
          </button>
        ))}
      </div>
      {!errors?.groups?.length ? (
        <div className="admin-empty-state" style={{ padding: '1.5rem 1rem' }}>No errors reported in this period.</div>
      ) : (
        <>
          <p className="admin-field-hint" style={{ margin: '0 0 0.5rem' }}>
            {errors.total} {errors.total === 1 ? 'error' : 'errors'} from {errors.visitors} {errors.visitors === 1 ? 'visitor' : 'visitors'}.
          </p>
          <div className="admin-email-log">
            {errors.groups.map(g => <SiteError key={g.fingerprint} group={g} />)}
          </div>
        </>
      )}

      {/* ── Alerts ── */}
      <h3 style={{ margin: '2rem 0 0.25rem' }}>Alerts</h3>
      <div className="admin-media-form-group" style={{ marginBottom: '0.75rem' }}>
        <label htmlFor="health-alert-emails">Send alerts to</label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input
            id="health-alert-emails"
            value={emails}
            onChange={e => setEmails(e.target.value)}
            placeholder="Every admin"
            style={{ flex: '1 1 260px' }}
            disabled={isSaving}
          />
          <button className="btn btn-outline admin-action-btn" onClick={saveEmails} disabled={isSaving || emails === savedEmails} style={{ gap: 6 }}>
            <Mail size={16} /> <span>Save</span>
          </button>
        </div>
        <p className="admin-field-hint" style={{ margin: '4px 0 0' }}>
          Separate addresses with commas. Empty sends to every admin. Now going to: {(settings.recipients || []).join(', ') || 'nobody'}.
        </p>
      </div>
      <div className="admin-delivery-toolbar">
        {muted ? (
          <button className="btn btn-outline admin-action-btn" onClick={resume} disabled={isSaving} style={{ gap: 6 }}>
            <Bell size={16} /> <span>Resume alerts</span>
          </button>
        ) : (
          <>
            <button className="btn btn-outline admin-action-btn" onClick={() => pause(1)} disabled={isSaving} style={{ gap: 6 }}>
              <BellOff size={16} /> <span>Pause 1 hour</span>
            </button>
            <button className="btn btn-outline admin-action-btn" onClick={() => pause(8)} disabled={isSaving} style={{ gap: 6 }}>
              <BellOff size={16} /> <span>Pause 8 hours</span>
            </button>
          </>
        )}
      </div>

      {status?.alerts?.length > 0 && (
        <div className="admin-email-log" style={{ marginTop: '0.75rem' }}>
          {status.alerts.map((a, i) => (
            <div key={`${a.created_at}-${i}`} className="admin-email-log-item">
              <div className="admin-email-log-header">
                <span className="admin-email-log-subject">{a.subject}</span>
                <span className={`admin-badge ${a.sent ? 'admin-badge-paid' : 'admin-badge-cancelled'}`}>{a.sent ? 'Sent' : 'Not sent'}</span>
              </div>
              <div className="admin-email-log-meta admin-delivery-meta">
                <span>{when(a.created_at)}</span>
                <span>{a.kind}</span>
                {a.error && <span>{a.error}</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
