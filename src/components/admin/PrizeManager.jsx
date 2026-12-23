import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Save, RefreshCw, CheckCircle, AlertTriangle } from 'lucide-react';
import { getEventById, updateEvent } from '../../utils/services/events';
import { getEventCategories, updateEventCategory } from '../../utils/services/categories';
import { describeSaveError } from '../../utils/services/errors';
import {
  MAX_PLACES, MAX_GROUPS, GROUP_MAX_LENGTH, NOTE_MAX_LENGTH, TAGLINE_MAX_LENGTH, MAX_AMOUNT, MAX_PURSE,
  hasPrizeColumns, prizeAmounts, prizeView, totalCashPrizes, placeLabel, formatRupees,
} from '../../utils/prizeMoney';
import { PrizeCards, PrizeHeading } from '../PrizeMoney';

/** "15,000" or "15000" -> 15000; '' -> null; anything else -> NaN. */
function parseRupees(text) {
  const clean = String(text ?? '').replace(/[,\s₹]/g, '');
  if (clean === '') return null;
  return /^\d+$/.test(clean) ? Number(clean) : NaN;
}

const linesOf = (text) => String(text || '').split('\n').map(l => l.trim()).filter(Boolean);

/** The saved rows as editable text. Amounts always hold MAX_PLACES slots. */
function toForm(event, categories) {
  const longest = Math.max(0, ...categories.map(c => prizeAmounts(c).length));
  const rows = {};
  categories.forEach(c => {
    const amounts = prizeAmounts(c).map(String);
    rows[c.id] = {
      amounts: [...amounts, ...Array(MAX_PLACES - amounts.length).fill('')],
      note: c.prize_note || '',
    };
  });
  return {
    visible: !!event.prizes_visible,
    purse: event.prize_purse == null ? '' : String(event.prize_purse),
    tagline: event.prize_tagline || '',
    groups: (event.prize_groups || []).join('\n'),
    // Columns shown: what is saved, and at least 1st and 2nd.
    places: Math.min(MAX_PLACES, Math.max(2, longest)),
    rows,
  };
}

/**
 * The form as database values, or { error } naming the first problem.
 * With `strict: false` (the live preview) problems are skipped and the bad
 * values dropped, so the preview keeps drawing while someone types.
 */
function fromForm(form, categories, { strict = true } = {}) {
  const errors = [];

  let purse = parseRupees(form.purse);
  if (Number.isNaN(purse) || (purse != null && purse > MAX_PURSE)) {
    errors.push('The headline purse must be a whole number of rupees, e.g. 300000.');
    purse = null;
  }

  let groups = [...new Set(linesOf(form.groups))];
  if (groups.length > MAX_GROUPS) errors.push(`At most ${MAX_GROUPS} groups.`);
  const longGroup = groups.find(g => g.length > GROUP_MAX_LENGTH);
  if (longGroup) {
    errors.push(`"${longGroup.slice(0, 20)}…" is too long for a group; keep each to ${GROUP_MAX_LENGTH} characters.`);
  }
  groups = groups.filter(g => g.length <= GROUP_MAX_LENGTH).slice(0, MAX_GROUPS);

  const rows = categories.map(cat => {
    const row = form.rows[cat.id] || { amounts: [], note: '' };
    const values = row.amounts.slice(0, form.places).map(parseRupees);
    while (values.length && values[values.length - 1] == null) values.pop();

    const gap = values.findIndex(v => v == null);
    if (gap !== -1) {
      errors.push(`${cat.name}: ${placeLabel(gap)} place is empty but a later place has a prize. Fill it in or clear the later places.`);
    }
    const valid = (v) => Number.isFinite(v) && v > 0 && v <= MAX_AMOUNT;
    if (values.some(v => v != null && !valid(v))) {
      errors.push(`${cat.name}: each prize must be a whole number of rupees above 0, e.g. 15000.`);
    }
    return {
      id: cat.id,
      prize_amounts: values.filter(valid),
      prize_note: row.note.trim().slice(0, NOTE_MAX_LENGTH) || null,
    };
  });

  if (strict && errors.length) return { error: errors[0] };
  return {
    event: {
      prizes_visible: !!form.visible,
      prize_purse: purse,
      prize_tagline: form.tagline.trim().slice(0, TAGLINE_MAX_LENGTH) || null,
      prize_groups: groups,
    },
    rows,
  };
}

const sameAmounts = (a, b) => a.length === b.length && a.every((n, i) => n === b[i]);

/**
 * Admin -> Prizes: the prize money on the homepage band, the category cards
 * and Event Details (migration 0032). One screen for the edition's settings
 * and every category's amounts, with a preview drawn by the site's own
 * component.
 */
export default function PrizeManager({ eventId }) {
  const [event, setEvent] = useState(null);
  const [categories, setCategories] = useState([]);
  const [form, setForm] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [message, setMessage] = useState(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    // Read fresh, not the site's cached copy: this screen must show what is saved.
    const [row, cats] = await Promise.all([
      getEventById(eventId),
      getEventCategories(eventId, eventId),
    ]);
    setEvent(row);
    setCategories(cats);
    setForm(row && hasPrizeColumns(row) ? toForm(row, cats) : null);
    setIsDirty(false);
    setIsLoading(false);
  }, [eventId]);

  useEffect(() => { load(); }, [load]);

  const edit = (changes) => {
    setForm(prev => ({ ...prev, ...changes }));
    setIsDirty(true);
    setMessage(null);
  };

  const editRow = (catId, changes) => {
    setForm(prev => ({ ...prev, rows: { ...prev.rows, [catId]: { ...prev.rows[catId], ...changes } } }));
    setIsDirty(true);
    setMessage(null);
  };

  const editAmount = (catId, index, value) => {
    const amounts = [...form.rows[catId].amounts];
    amounts[index] = value;
    editRow(catId, { amounts });
  };

  // What the site would show with the form as it stands, before saving.
  const draft = useMemo(() => {
    if (!form || !event) return null;
    const values = fromForm(form, categories, { strict: false });
    const byId = new Map(values.rows.map(r => [r.id, r]));
    const draftEvent = { ...event, ...values.event };
    const draftCats = categories.map(c => ({ ...c, ...byId.get(c.id) }));
    return {
      event: draftEvent,
      categories: draftCats,
      total: totalCashPrizes(draftEvent, draftCats),
      // Always drawn here, so the preview works while the band is switched off.
      view: prizeView({ ...draftEvent, prizes_visible: true }, draftCats),
    };
  }, [form, event, categories]);

  const handleSave = async () => {
    const values = fromForm(form, categories);
    if (values.error) { setMessage({ kind: 'error', text: values.error }); return; }

    setIsSaving(true);
    setMessage(null);
    try {
      await updateEvent(event.id, values.event);
      // Only the categories whose prizes changed.
      const changed = values.rows.filter(r => {
        const saved = categories.find(c => c.id === r.id);
        return !sameAmounts(prizeAmounts(saved), r.prize_amounts) || (saved.prize_note || null) !== r.prize_note;
      });
      await Promise.all(changed.map(r =>
        updateEventCategory(r.id, { prize_amounts: r.prize_amounts, prize_note: r.prize_note })));
      await load();
      setMessage({
        kind: 'success',
        text: values.event.prizes_visible
          ? 'Prizes saved. Visitors see them on their next page load.'
          : 'Prizes saved. They stay hidden on the site until you switch them on.',
      });
    } catch (err) {
      setMessage({ kind: 'error', text: describeSaveError(err, 'prize money') });
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) return <div className="admin-empty-state">Loading prizes...</div>;
  if (!event) return (
    <div className="admin-empty-state" style={{ padding: '3rem 1rem' }}>
      <p>No event found in the database. Please seed the events table first.</p>
    </div>
  );
  if (!form) return (
    <div className="admin-empty-state" style={{ padding: '3rem 1rem' }}>
      <p>
        Prize money needs a database update first. Run <code>supabase/migrations/0032_prize_money.sql</code> in
        the Supabase SQL editor, then reload this page. It fills in this edition&apos;s prizes from the poster.
      </p>
    </div>
  );

  const groupCount = Math.max(1, linesOf(form.groups).length);
  const purse = parseRupees(form.purse);
  const purseMismatch = Number.isFinite(purse) && purse > 0 && draft.total > 0 && purse !== draft.total;

  return (
    <div>
      <div className="admin-media-header">
        <h3 style={{ margin: 0 }}>Prize Money</h3>
        <button className="btn btn-primary admin-action-btn" onClick={handleSave} disabled={isSaving || !isDirty} style={{ gap: '6px' }}>
          {isSaving ? <RefreshCw size={18} className="spin" /> : <Save size={18} />}
          <span className="admin-action-label">{isSaving ? 'Saving...' : 'Save Changes'}</span>
        </button>
      </div>

      {message && (
        <div className={`admin-save-msg ${message.kind}`} role={message.kind === 'error' ? 'alert' : 'status'}>
          {message.kind === 'error' ? <AlertTriangle size={16} /> : <CheckCircle size={16} />} {message.text}
        </div>
      )}

      <div className="admin-event-form glass">
        <h4 className="admin-form-section-title">On the Website</h4>
        <div className="admin-event-toggle">
          <label className="admin-toggle-label">
            <input
              type="checkbox"
              checked={form.visible}
              onChange={(e) => edit({ visible: e.target.checked })}
              className="admin-toggle-checkbox"
            />
            <span className="admin-toggle-switch"></span>
            <span>Show prize money on the website</span>
          </label>
        </div>
        <span className="admin-field-hint">
          The prize band on the homepage (just before the categories), a prize line on each category card,
          and a Prize Money block on Event Details. Off hides all three; everything below stays saved.
        </span>

        <div className="admin-media-form-grid" style={{ marginTop: '1rem' }}>
          <div className="admin-media-form-group">
            <label htmlFor="prize-purse">Headline Purse (₹)</label>
            <input
              id="prize-purse"
              inputMode="numeric"
              value={form.purse}
              onChange={(e) => edit({ purse: e.target.value })}
              placeholder={draft.total > 0 ? `Empty shows ${formatRupees(draft.total)}` : 'e.g. 300000'}
            />
            <span className="admin-field-hint">
              The big number at the top. Leave empty to show the prizes below added up.
            </span>
          </div>
          <div className="admin-media-form-group">
            <label htmlFor="prize-tagline">Tagline</label>
            <input
              id="prize-tagline"
              value={form.tagline}
              maxLength={TAGLINE_MAX_LENGTH}
              onChange={(e) => edit({ tagline: e.target.value })}
              placeholder="Up for grabs. Are you in?"
            />
            <span className="admin-field-hint">The line under the purse. Leave empty for none.</span>
          </div>
        </div>

        <div className="admin-media-form-group" style={{ marginTop: '0.75rem' }}>
          <label htmlFor="prize-groups">Prize Groups — one per line</label>
          <textarea
            id="prize-groups"
            value={form.groups}
            onChange={(e) => edit({ groups: e.target.value })}
            rows={4}
            placeholder={'Men · Below 40\nMen · Above 40\nWomen · Below 40\nWomen · Above 40'}
            style={{ resize: 'vertical' }}
          />
          <span className="admin-field-hint">
            Every prize below is paid once in each group, so totals multiply by the number of groups
            (now {groupCount}). Leave empty for one overall winner per place. Up to {MAX_GROUPS}, {GROUP_MAX_LENGTH} characters each.
          </span>
        </div>

        <h4 className="admin-form-section-title" style={{ marginTop: '1.5rem' }}>Prizes per Category</h4>
        {categories.length === 0 ? (
          <p className="admin-field-hint">Add categories in the Categories tab first.</p>
        ) : (
          <>
            <div className="admin-media-form-group" style={{ maxWidth: '260px' }}>
              <label htmlFor="prize-places">Places with Cash Prizes</label>
              <select id="prize-places" value={form.places} onChange={(e) => edit({ places: Number(e.target.value) })}>
                {Array.from({ length: MAX_PLACES }, (_, i) => i + 1).map(n => (
                  <option key={n} value={n}>{n === 1 ? '1st only' : `1st to ${placeLabel(n - 1)}`}</option>
                ))}
              </select>
            </div>

            <div className="admin-table-wrap" style={{ marginTop: '0.75rem' }}>
              <table className="admin-table admin-prize-table">
                <thead>
                  <tr>
                    <th scope="col">Category</th>
                    {Array.from({ length: form.places }, (_, i) => (
                      <th key={i} scope="col">{placeLabel(i)} (₹)</th>
                    ))}
                    <th scope="col">Other prize</th>
                    <th scope="col">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.map(cat => {
                    const row = form.rows[cat.id];
                    const draftCat = draft.categories.find(c => c.id === cat.id);
                    const total = prizeAmounts(draftCat).reduce((s, n) => s + n, 0) * groupCount;
                    return (
                      <tr key={cat.id}>
                        <td className="admin-cell-name admin-prize-cat">
                          {cat.name}
                          <span className="admin-cell-muted admin-prize-distance">{cat.distance}</span>
                        </td>
                        {Array.from({ length: form.places }, (_, i) => (
                          <td key={i} className="admin-prize-place" data-label={`${placeLabel(i)} (₹)`}>
                            <input
                              className="admin-prize-amount"
                              inputMode="numeric"
                              value={row.amounts[i]}
                              onChange={(e) => editAmount(cat.id, i, e.target.value)}
                              placeholder="—"
                              aria-label={`${cat.name}, ${placeLabel(i)} place prize in rupees`}
                            />
                          </td>
                        ))}
                        <td className="admin-prize-other" data-label="Other prize">
                          <input
                            className="admin-prize-note"
                            value={row.note}
                            maxLength={NOTE_MAX_LENGTH}
                            onChange={(e) => editRow(cat.id, { note: e.target.value })}
                            placeholder="e.g. Gift hampers"
                            aria-label={`${cat.name}, non-cash prize`}
                          />
                        </td>
                        <td className="admin-cell-muted admin-prize-total" data-label="Total">{total > 0 ? formatRupees(total) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <span className="admin-field-hint">
              Amounts are per group. Leave a category&apos;s amounts empty for no cash prize. Other prize is
              anything that is not cash, shown with the category, e.g. Gift hampers or Trophy for top 3.
            </span>

            <p className="admin-prize-sum">
              Cash prizes add up to <strong>{formatRupees(draft.total)}</strong>
              {groupCount > 1 && <> (each amount × {groupCount} groups)</>}.
            </p>
            {purseMismatch && (
              <span className="admin-field-hint admin-field-hint--warn">
                The headline says {formatRupees(purse)}, which is {formatRupees(Math.abs(purse - draft.total))}{' '}
                {purse > draft.total ? 'more' : 'less'} than the cash prizes add up to. Runners can add these
                up themselves; leave the headline empty to show {formatRupees(draft.total)}.
              </span>
            )}
          </>
        )}

        <h4 className="admin-form-section-title" style={{ marginTop: '1.5rem' }}>Preview</h4>
        {draft.view ? (
          <div className="admin-prize-preview prize-section" data-theme="dark">
            <PrizeHeading view={draft.view} />
            {draft.view.tagline && <p className="prize-sub">{draft.view.tagline}</p>}
            <PrizeCards view={draft.view} />
          </div>
        ) : (
          <p className="admin-field-hint">Nothing to show yet: give at least one category a prize.</p>
        )}
        <span className="admin-field-hint">
          The homepage band as it will look, updated as you edit and before you save.
          {!form.visible && ' It is switched off, so the site does not show it.'}
        </span>
      </div>
    </div>
  );
}
