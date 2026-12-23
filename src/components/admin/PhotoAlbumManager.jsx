import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Plus, Trash2, Edit3, ArrowUp, ArrowDown, Eye, EyeOff, AlertTriangle, ExternalLink,
} from 'lucide-react';
import ContentModal from './ContentModal';
import {
  getAllPhotoAlbums, addPhotoAlbum, updatePhotoAlbum, deletePhotoAlbum, reorderPhotoAlbums,
} from '../../utils/services/photoAlbums';
import { getSiteSettings, updateSiteSettings } from '../../utils/services/siteSettings';
import { describeSaveError } from '../../utils/services/errors';
import { driveFolderUrl, parseDriveFolderId, slugify } from '../../utils/photoAlbums';

const emptyForm = { link: '', label: '', is_published: true };

const MIGRATION_HINT =
  'Run supabase/migrations/0041_photo_albums.sql in the Supabase SQL editor, then reload this page.';

function describeLoadError(error) {
  const message = error?.message || '';
  if (/photo_albums/i.test(message) && /does not exist|schema cache/i.test(message)) {
    return `The photo albums table does not exist yet. ${MIGRATION_HINT} Until then the Photos page shows its three built-in albums.`;
  }
  return message ? `Could not load photo albums: ${message}` : 'Could not load photo albums.';
}

/**
 * How many photos the site can see in a published album, read through the
 * same route the Photos page uses, so it confirms the folder is shared
 * correctly. A new album can take up to a minute to be listed.
 */
function PhotoCount({ folderId }) {
  const [state, setState] = useState({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/photos?folder=${encodeURIComponent(folderId)}`)
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (cancelled) return;
        if (res.ok && Array.isArray(body?.photos)) setState({ status: 'ok', count: body.photos.length });
        else if (res.status === 404) setState({ status: 'pending' });
        else setState({ status: 'error' });
      })
      .catch(() => { if (!cancelled) setState({ status: 'error' }); });
    return () => { cancelled = true; };
  }, [folderId]);

  if (state.status === 'loading') return <span>Counting photos…</span>;
  if (state.status === 'pending') return <span>Photo count shows within a minute of saving.</span>;
  if (state.status === 'error') {
    return (
      <span className="admin-photo-warning">
        Could not read this folder. Check it is shared as &ldquo;Anyone with the link&rdquo;.
      </span>
    );
  }
  if (state.count === 0) {
    return (
      <span className="admin-photo-warning">
        No photos found. The folder may be empty, hold only videos, or not be shared publicly.
      </span>
    );
  }
  return <span>{state.count} photo{state.count === 1 ? '' : 's'}</span>;
}

/** The on/off switch for the whole Photos page (site_settings, 0041). */
function PageSwitch() {
  const [row, setRow] = useState(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    getSiteSettings({ fresh: true }).then((r) => { if (!cancelled) setRow(r || null); });
    return () => { cancelled = true; };
  }, []);

  if (row === undefined) return null;
  if (!row || !('photos_page_enabled' in row)) {
    return (
      <div className="admin-drive-warning" style={{ marginBottom: '1rem' }}>
        <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>The on/off switch for the Photos page needs the new database settings. {MIGRATION_HINT}</span>
      </div>
    );
  }

  const enabled = row.photos_page_enabled !== false;

  const toggle = async () => {
    setSaving(true);
    setError('');
    try {
      setRow(await updateSiteSettings({ photos_page_enabled: !enabled }));
    } catch (err) {
      setError(describeSaveError(err, 'the Photos page setting'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="admin-event-toggle" style={{ marginBottom: '1.25rem' }}>
      <label className="admin-toggle-label">
        <input
          type="checkbox"
          checked={enabled}
          onChange={toggle}
          disabled={saving}
          className="admin-toggle-checkbox"
          aria-describedby="photos-page-switch-hint"
        />
        <span className="admin-toggle-switch"></span>
        <span>{enabled ? 'Photos page is on the website' : 'Photos page is hidden from the website'}</span>
      </label>
      <p id="photos-page-switch-hint" className="admin-field-hint" style={{ marginTop: '0.4rem' }}>
        Off hides the page and its links in the menu and footer. The albums below are kept.
      </p>
      {error && <p className="admin-photo-warning" role="alert">{error}</p>}
    </div>
  );
}

/**
 * Admin -> Photos: the on/off switch for the /photos page, and its albums.
 * Each album is a Google Drive folder, shown as a tab in this order. The
 * photos stay on Drive; only the folder's id is saved (0041).
 */
export default function PhotoAlbumManager() {
  const [items, setItems] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const addButtonRef = useRef(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      setItems(await getAllPhotoAlbums());
      setLoadError('');
    } catch (err) {
      setLoadError(describeLoadError(err));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const onInput = (e) => {
    const { name, value, type, checked } = e.target;
    setForm(prev => ({ ...prev, [name]: type === 'checkbox' ? checked : value }));
    setError('');
  };

  const startAdd = () => {
    setForm(emptyForm); setEditing(null); setError(''); setShowForm(true);
  };

  const startEdit = (item) => {
    setForm({ link: driveFolderUrl(item.folder_id), label: item.label || '', is_published: item.is_published !== false });
    setEditing(item); setError(''); setShowForm(true);
  };

  const closeForm = useCallback(() => {
    setShowForm(false); setEditing(null);
  }, []);

  const folderId = parseDriveFolderId(form.link);

  const save = async (e) => {
    e.preventDefault();
    if (!form.link.trim()) { setError('Paste the Google Drive folder link.'); return; }
    if (!folderId) {
      setError('That is not a Google Drive folder link. Open the folder in Drive, press Share, set it to “Anyone with the link”, copy the link and paste it here.');
      return;
    }
    const label = form.label.trim();
    if (!label) { setError('Give the album a name. It is the tab’s name on the Photos page.'); return; }
    const duplicate = items.find(i => i.folder_id === folderId && i.id !== editing?.id);
    if (duplicate) { setError(`That folder is already an album, “${duplicate.label}”.`); return; }

    setIsSaving(true);
    try {
      const payload = { label, folder_id: folderId, is_published: form.is_published };
      if (editing) {
        await updatePhotoAlbum(editing.id, payload);
      } else {
        const slug = slugify(label, items.map(i => i.slug));
        await addPhotoAlbum({ ...payload, slug, display_order: items.length });
      }
      closeForm();
      setForm(emptyForm);
      await load();
    } catch (err) {
      setError(describeSaveError(err, 'photo album'));
    } finally {
      setIsSaving(false);
    }
  };

  const remove = async (item) => {
    if (!window.confirm(`Remove the “${item.label}” album from the Photos page? The photos stay in Google Drive.`)) return;
    try {
      await deletePhotoAlbum(item.id);
      await load();
      addButtonRef.current?.focus();
    } catch (err) { window.alert(describeSaveError(err, 'photo album')); }
  };

  const togglePublished = async (item) => {
    try {
      await updatePhotoAlbum(item.id, { is_published: !item.is_published });
      await load();
    } catch (err) { window.alert(describeSaveError(err, 'photo album')); }
  };

  const move = async (index, direction) => {
    const target = index + direction;
    if (target < 0 || target >= items.length) return;
    const moved = items[index];
    const next = [...items];
    [next[index], next[target]] = [next[target], next[index]];
    setItems(next);
    requestAnimationFrame(() => {
      const row = document.querySelector(`[data-album-id="${moved.id}"]`);
      const same = row?.querySelector(`[data-action="${direction < 0 ? 'up' : 'down'}"]`);
      const other = row?.querySelector(`[data-action="${direction < 0 ? 'down' : 'up'}"]`);
      (same && !same.disabled ? same : other)?.focus();
    });
    try {
      await reorderPhotoAlbums(next.map(i => i.id));
    } catch (err) {
      window.alert(describeSaveError(err, 'photo albums'));
      await load();
    }
  };

  return (
    <div className="admin-event-form glass">
      <h4 className="admin-form-section-title">Photos page</h4>
      <p className="admin-field-hint" style={{ marginTop: '-0.5rem', marginBottom: '1rem' }}>
        Event photos shown straight from Google Drive, as a photo grid with one tab per album. Add a
        Drive folder link for each album. The folder must be shared as &ldquo;Anyone with the link can
        view&rdquo;. Nothing is uploaded to the site, and photos added to a folder appear on the page
        within an hour.
      </p>

      <PageSwitch />

      {isLoading ? (
        <div className="admin-empty-state">Loading albums…</div>
      ) : loadError ? (
        <div className="admin-drive-warning">
          <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{loadError}</span>
        </div>
      ) : (
        <>
          <div className="admin-reg-actions" style={{ justifyContent: 'space-between' }}>
            <span className="text-muted" style={{ fontSize: '0.85rem', alignSelf: 'center' }}>
              {items.length} album{items.length === 1 ? '' : 's'}
              {items.some(i => !i.is_published) && ` · ${items.filter(i => !i.is_published).length} hidden`}
            </span>
            <button ref={addButtonRef} type="button" className="btn btn-primary admin-action-btn" onClick={startAdd} style={{ gap: '6px' }}>
              <Plus size={18} aria-hidden="true" /> <span className="admin-action-label">Add Album</span>
            </button>
          </div>

          {items.length === 0 ? (
            <div className="admin-empty-state" style={{ padding: '2rem 1rem' }}>
              <p>No albums yet. The Photos page says photos are on their way until you add one.</p>
            </div>
          ) : (
            <div className="admin-content-list">
              {items.map((item, index) => (
                <div key={item.id} data-album-id={item.id} className={`admin-content-row glass ${item.is_published ? '' : 'is-hidden'}`}>
                  <div className="admin-content-main">
                    <div className="admin-content-title">
                      {item.label}
                      {index === items.findIndex(i => i.is_published) && <span className="admin-content-flag admin-content-flag--featured">Opens first</span>}
                      {!item.is_published && <span className="admin-content-flag">Hidden</span>}
                    </div>
                    <p className="admin-content-body">
                      {item.is_published ? <PhotoCount folderId={item.folder_id} /> : 'Not on the site'}
                      {' · '}
                      <a className="admin-sponsor-link" href={driveFolderUrl(item.folder_id)} target="_blank" rel="noopener noreferrer">
                        Open in Drive <ExternalLink size={12} aria-hidden="true" />
                        <span className="sr-only"> (opens in a new tab)</span>
                      </a>
                    </p>
                  </div>
                  <div className="admin-content-actions">
                    <button type="button" className="admin-cat-action-btn" data-action="up" onClick={() => move(index, -1)} disabled={index === 0} aria-label={`Move “${item.label}” up`}><ArrowUp size={14} aria-hidden="true" /></button>
                    <button type="button" className="admin-cat-action-btn" data-action="down" onClick={() => move(index, 1)} disabled={index === items.length - 1} aria-label={`Move “${item.label}” down`}><ArrowDown size={14} aria-hidden="true" /></button>
                    <button type="button" className="admin-cat-action-btn" onClick={() => togglePublished(item)} aria-label={item.is_published ? `Hide “${item.label}” from the site` : `Show “${item.label}” on the site`}>
                      {item.is_published ? <Eye size={14} aria-hidden="true" /> : <EyeOff size={14} aria-hidden="true" />}
                    </button>
                    <button type="button" className="admin-cat-action-btn" onClick={() => startEdit(item)} aria-label={`Edit “${item.label}”`}><Edit3 size={14} aria-hidden="true" /> Edit</button>
                    <button type="button" className="admin-cat-action-btn admin-cat-delete-btn" onClick={() => remove(item)} aria-label={`Delete “${item.label}”`}><Trash2 size={14} aria-hidden="true" /></button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {showForm && (
        <ContentModal
          title={editing ? `Edit “${editing.label}”` : 'Add Album'}
          error={error}
          isSaving={isSaving}
          onSubmit={save}
          onClose={closeForm}
        >
          <div className="admin-media-form-group">
            <label htmlFor="album-link">Google Drive folder link <span className="admin-required" aria-hidden="true">*</span></label>
            <input
              id="album-link"
              name="link"
              value={form.link}
              onChange={onInput}
              placeholder="https://drive.google.com/drive/folders/…"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              aria-required="true"
              aria-invalid={(!!form.link.trim() && !folderId) || undefined}
              aria-describedby="album-link-hint album-link-status"
            />
            <span id="album-link-hint" className="admin-field-hint">
              In Drive, open the folder, press Share, set General access to &ldquo;Anyone with the
              link&rdquo; and copy the link. Sub-folders inside it are included.
            </span>
            <span id="album-link-status" className="admin-field-hint" aria-live="polite">
              {form.link.trim() && (folderId ? 'Folder link recognised.' : 'That does not look like a Drive folder link yet.')}
            </span>
          </div>

          <div className="admin-media-form-group" style={{ marginTop: '0.85rem' }}>
            <label htmlFor="album-label">Album name <span className="admin-required" aria-hidden="true">*</span></label>
            <input id="album-label" name="label" value={form.label} onChange={onInput} placeholder="e.g. Highlights, or the photographer’s name" maxLength={40} aria-required="true" aria-describedby="album-label-hint" />
            <span id="album-label-hint" className="admin-field-hint">The tab&apos;s name on the Photos page.</span>
          </div>

          <div className="admin-event-toggle" style={{ marginTop: '1rem' }}>
            <label className="admin-toggle-label">
              <input type="checkbox" name="is_published" checked={form.is_published} onChange={onInput} className="admin-toggle-checkbox" />
              <span className="admin-toggle-switch"></span>
              <span>{form.is_published ? 'Visible on the site' : 'Hidden until you publish it'}</span>
            </label>
          </div>
        </ContentModal>
      )}
    </div>
  );
}
