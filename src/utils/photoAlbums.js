/**
 * GODA photo albums, served straight from Google Drive.
 *
 * Each album is a Drive folder shared as "Anyone with the link can view".
 * Admins add, rename, reorder and hide albums in Admin -> Photos (table
 * photo_albums, migration 0041). Nothing is copied into Supabase Storage:
 * /api/photos lists a published folder on Drive and the page loads Drive's
 * own resized thumbnails.
 *
 * Shared by the page, the admin and /api/photos, so it must not import the
 * Supabase client.
 */

// Used until migration 0041 runs, and if the albums cannot be read at all, so
// the page never goes blank because of the database.
export const DEFAULT_PHOTO_ALBUMS = [
  { slug: 'highlights', label: 'Highlights', folder_id: '1b4KCCXvpBAyiyUMC2ZYSDhSiFeU8IRp6' },
  { slug: 'vibecam', label: 'Vibecam', folder_id: '1GXKgWEhNSS0lsmfLr8koflAI_N2T9zXq' },
  { slug: 'dhurvesh-more', label: 'Dhurvesh More', folder_id: '1LRemL4osJ7c332ynvnuUlgWcUxZOcmOn' },
];

const FOLDER_ID = /^[A-Za-z0-9_-]{10,100}$/;

export const isDriveFolderId = (value) => FOLDER_ID.test(value || '');

/**
 * The folder id from anything an admin is likely to paste: a folder link
 * (drive.google.com/drive/folders/<id>?usp=sharing, /drive/u/0/folders/<id>),
 * an old open?id=<id> link, or the bare id. null if it is none of these, or a
 * link to a single file rather than a folder.
 */
export function parseDriveFolderId(input) {
  const text = (input || '').trim();
  if (!text) return null;
  if (isDriveFolderId(text)) return text;

  let url;
  try {
    url = new URL(text.startsWith('http') ? text : `https://${text}`);
  } catch {
    return null;
  }
  if (!/(^|\.)drive\.google\.com$/i.test(url.hostname)) return null;

  const fromPath = url.pathname.match(/\/folders\/([A-Za-z0-9_-]+)/);
  if (fromPath && isDriveFolderId(fromPath[1])) return fromPath[1];

  const id = url.searchParams.get('id');
  if (/^\/(open|embeddedfolderview)$/.test(url.pathname) && isDriveFolderId(id)) return id;

  return null;
}

/** A URL-safe slug from a tab name, unique among `taken`. */
export function slugify(label, taken = []) {
  const base = (label || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 34) || 'album';
  let slug = base;
  for (let n = 2; taken.includes(slug); n += 1) slug = `${base}-${n}`;
  return slug;
}

export const driveFolderUrl = (folderId) => `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;

// Drive resizes on its side, so a phone never downloads the ~20 MB originals.
export const driveThumbnailUrl = (fileId, width = 800) =>
  `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w${width}`;

export const driveDownloadUrl = (fileId) =>
  `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;
