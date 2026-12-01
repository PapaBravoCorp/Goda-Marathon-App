import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, CheckCircle, AlertTriangle } from 'lucide-react';
import { listViewers, setViewerAccess, describeTeamError } from '../../utils/services/teamAccess';
import { DETAIL_GROUPS, countSwitchedOn } from '../../utils/viewerAccess';

const formatWhen = (iso) => (iso
  ? new Date(iso).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  })
  : '');

// Shown so nobody has to guess what a viewer sees with everything off.
const ALWAYS_SHOWN = 'name, bib, category, payment status, amount paid, coupon code, Razorpay ID, '
  + 'registration time, T-shirt size and city';

function Switch({ id, checked, disabled, onChange, children }) {
  return (
    <label className="admin-toggle-label admin-team-switch" htmlFor={id}>
      <input
        id={id}
        type="checkbox"
        className="admin-toggle-checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="admin-toggle-switch" aria-hidden="true"></span>
      <span className="admin-team-switch-text">{children}</span>
    </label>
  );
}

function ViewerCard({ viewer, status, onChange }) {
  const id = viewer.user_id;
  const busy = (column) => status?.saving?.includes(column);
  const switchedOn = countSwitchedOn(viewer);

  return (
    <section className={`glass admin-team-card${viewer.active ? '' : ' is-off'}`} aria-labelledby={`team-${id}`}>
      <div className="admin-team-card-head">
        <div className="admin-team-who">
          <h4 id={`team-${id}`}>{viewer.name || viewer.login_email || 'Unnamed login'}</h4>
          {viewer.login_email && <p className="admin-team-login">{viewer.login_email}</p>}
          <p className="admin-team-meta">
            {viewer.last_sign_in_at ? `Last signed in ${formatWhen(viewer.last_sign_in_at)}` : 'Has never signed in'}
          </p>
        </div>
        <span className={`admin-badge ${viewer.active ? 'admin-badge-paid' : 'admin-badge-cancelled'}`}>
          {viewer.active ? 'Active' : 'Off'}
        </span>
      </div>

      <Switch
        id={`team-${id}-active`}
        checked={viewer.active}
        disabled={busy('active')}
        onChange={(value) => onChange(viewer, 'active', value)}
      >
        <span className="admin-team-switch-name">Can sign in</span>
        <span className="admin-field-hint">
          {viewer.active
            ? 'Sees the Stats and Runners tabs.'
            : 'Access is off: signing in is refused. The settings below are kept for when it is switched back on.'}
        </span>
      </Switch>

      <h5 className="admin-team-subtitle">
        Runners tab also shows <span className="admin-team-count">{switchedOn} of {DETAIL_GROUPS.length}</span>
      </h5>
      <ul className="admin-team-switches">
        {DETAIL_GROUPS.map((g) => (
          <li key={g.column}>
            <Switch
              id={`team-${id}-${g.column}`}
              checked={viewer[g.column] === true}
              disabled={busy(g.column)}
              onChange={(value) => onChange(viewer, g.column, value)}
            >
              <span className="admin-team-switch-name">{g.label}</span>
              <span className="admin-field-hint">{viewer[g.column] ? g.on : g.off}</span>
              {g.caution && <span className="admin-team-caution">{g.caution}</span>}
            </Switch>
          </li>
        ))}
      </ul>

      <div className="admin-team-foot" role="status">
        {status?.saving?.length ? (
          <span>Saving…</span>
        ) : status?.saved ? (
          <span className="admin-team-saved"><CheckCircle size={14} aria-hidden="true" /> Saved. Shows on their next Refresh.</span>
        ) : null}
        <span className="admin-team-meta">
          {viewer.updated_at
            ? `Last changed ${formatWhen(viewer.updated_at)}${viewer.updated_by_email ? ` by ${viewer.updated_by_email}` : ''}`
            : 'Not changed yet'}
        </span>
      </div>
      {status?.error && (
        <div className="admin-save-msg error" role="alert">
          <AlertTriangle size={16} aria-hidden="true" /> {status.error}
        </div>
      )}
    </section>
  );
}

/**
 * Admin -> Team: who has a view-only login and which personal details each
 * one sees in the Runners tab. Every switch saves at once. The database
 * enforces them (list_runners(), migration 0031), so a switched-off detail
 * never reaches that person's browser.
 */
export default function TeamAccessManager() {
  const [viewers, setViewers] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  // Per viewer: { saving: [columns in flight], saved: bool, error: text }.
  const [status, setStatus] = useState({});
  const latestLoad = useRef(0);

  const load = useCallback(async () => {
    const request = ++latestLoad.current;
    setIsLoading(true);
    try {
      const data = await listViewers();
      if (request !== latestLoad.current) return;
      setViewers(data);
      setStatus({});
      setLoadError('');
    } catch (err) {
      if (request !== latestLoad.current) return;
      console.error('Error loading team access', err);
      setLoadError(describeTeamError(err));
    } finally {
      if (request === latestLoad.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const patchViewer = (id, fields) =>
    setViewers((list) => list.map((v) => (v.user_id === id ? { ...v, ...fields } : v)));

  const patchStatus = (id, fn) =>
    setStatus((all) => ({ ...all, [id]: fn(all[id] || { saving: [] }) }));

  // Shown at once, put back if the save fails.
  const handleChange = async (viewer, column, value) => {
    const id = viewer.user_id;
    patchViewer(id, { [column]: value });
    patchStatus(id, (s) => ({ saving: [...s.saving, column], saved: false, error: '' }));
    try {
      const saved = await setViewerAccess(id, { [column]: value });
      patchViewer(id, {
        [column]: saved?.[column] ?? value,
        updated_at: saved?.updated_at ?? new Date().toISOString(),
        updated_by_email: saved?.updated_by_email ?? null,
      });
      patchStatus(id, (s) => {
        const saving = s.saving.filter((c) => c !== column);
        return { saving, saved: saving.length === 0 && !s.error, error: s.error };
      });
    } catch (err) {
      console.error('Error saving team access', err);
      patchViewer(id, { [column]: !value });
      patchStatus(id, (s) => ({
        saving: s.saving.filter((c) => c !== column), saved: false, error: describeTeamError(err),
      }));
    }
  };

  return (
    <div className="admin-team-panel">
      <div className="admin-media-header">
        <h3 style={{ margin: 0 }}>Team access</h3>
        <button className="btn btn-outline admin-action-btn" onClick={load} disabled={isLoading}>
          <RefreshCw size={18} className={isLoading ? 'spin' : ''} aria-hidden="true" />
          <span className="admin-action-label">Refresh</span>
        </button>
      </div>

      <p className="admin-field-hint admin-team-intro">
        View-only logins see the Stats and Runners tabs and can change nothing. Everyone always sees {ALWAYS_SHOWN}.
        Switch on more for each person below. Each switch saves at once and shows on their next Refresh.
        A detail that is off never leaves the database.
      </p>

      {loadError && <div className="admin-save-msg error" role="alert">{loadError}</div>}

      {!isLoading && !loadError && viewers.length === 0 && (
        <div className="admin-empty-state">
          No view-only logins yet. Add one with the steps in the README, under &ldquo;Stats viewers&rdquo;.
        </div>
      )}

      <div className="admin-team-list">
        {viewers.map((v) => (
          <ViewerCard key={v.user_id} viewer={v} status={status[v.user_id]} onChange={handleChange} />
        ))}
      </div>

      <p className="admin-field-hint admin-team-intro">
        Adding a login, or removing one for good, is done in Supabase (README, &ldquo;Stats viewers&rdquo;).
        To stop someone at once, switch off &ldquo;Can sign in&rdquo;.
      </p>
    </div>
  );
}
