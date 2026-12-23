/**
 * GET /api/photos?album=<slug>
 *
 * Lists the photos in one GODA 2026 album (a public Google Drive folder, see
 * src/utils/photoAlbums.js) so the /photos page can show them without copying
 * anything into Supabase Storage.
 *
 * - With GOOGLE_DRIVE_API_KEY set (server-side only, never VITE_), folders are
 *   listed with the Drive API. Without it, the route reads Drive's public
 *   embedded folder view, which needs no key but is not an official API and
 *   could change; the key is the sturdier option.
 * - Only the folders in PHOTO_ALBUMS can be listed, so the route cannot be used
 *   to read arbitrary Drive folders on our quota.
 * - Responses are cached at Vercel's edge for an hour (and served stale for a
 *   day while refreshing), so a crowd of runners opening the page costs a
 *   handful of Drive calls, and photos added to a folder appear within the hour.
 */
import { PHOTO_ALBUMS, findAlbum } from '../src/utils/photoAlbums.js';

const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';

// Guards against a folder tree far bigger than an event album should be.
const MAX_FOLDERS = 30;
const MAX_DEPTH = 3;
const MAX_PHOTOS = 5000;

const CACHE_OK = 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400';
const CACHE_ERROR = 'public, max-age=0, s-maxage=60';

// Survives between requests on a warm function instance, on top of the edge cache.
const memoryCache = new Map();
const MEMORY_TTL_MS = 60 * 60 * 1000;

class DriveError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function listChildrenViaApi(folderId, apiKey, fetchImpl) {
  const items = [];
  let pageToken;
  do {
    const params = new URLSearchParams({
      q: `'${folderId}' in parents and trashed = false`,
      fields: 'nextPageToken, files(id, name, mimeType, imageMediaMetadata(width, height, rotation))',
      pageSize: '1000',
      orderBy: 'name',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
      key: apiKey,
    });
    if (pageToken) params.set('pageToken', pageToken);

    const res = await fetchImpl(`${DRIVE_FILES_URL}?${params}`);
    if (!res.ok) {
      let reason = '';
      try {
        const body = await res.json();
        reason = body?.error?.message || '';
      } catch {
        // Not JSON; the status is enough.
      }
      throw new DriveError(`Drive returned ${res.status}${reason ? `: ${reason}` : ''}`, res.status);
    }
    const body = await res.json();
    for (const f of body.files || []) {
      if (f.mimeType === FOLDER_MIME) {
        items.push({ kind: 'folder', id: f.id, name: f.name });
      } else if (typeof f.mimeType === 'string' && f.mimeType.startsWith('image/')) {
        const meta = f.imageMediaMetadata || {};
        // A portrait photo often arrives as landscape pixels plus a rotation
        // flag; Drive's thumbnail is already upright.
        const sideways = meta.rotation === 1 || meta.rotation === 3;
        items.push({
          kind: 'image',
          id: f.id,
          name: f.name,
          width: (sideways ? meta.height : meta.width) || null,
          height: (sideways ? meta.width : meta.height) || null,
        });
      }
    }
    pageToken = body.nextPageToken;
  } while (pageToken);
  return items;
}

const EMBED_URL = 'https://drive.google.com/embeddedfolderview';
const IMAGE_EXT = /\.(jpe?g|png|webp|heic|heif|gif|tiff?)$/i;

const decodeEntities = (text) =>
  text
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/**
 * Reads the entries out of Drive's embedded folder view HTML. Each entry is a
 * `flip-entry` block whose link goes to /file/d/<id> (a file) or
 * /drive/folders/<id> (a sub-folder), with the name in `flip-entry-title`.
 */
export function parseEmbeddedFolder(html) {
  const items = [];
  const blocks = html.split(/class="flip-entry"/).slice(1);
  for (const block of blocks) {
    const href = (block.match(/href="([^"]+)"/) || [])[1] || '';
    const name = decodeEntities(((block.match(/flip-entry-title">([^<]*)</) || [])[1] || '').trim());
    const folder = href.match(/\/drive\/(?:u\/\d+\/)?folders\/([\w-]+)/);
    const file = href.match(/\/file\/d\/([\w-]+)/);
    if (folder) {
      items.push({ kind: 'folder', id: folder[1], name });
    } else if (file && IMAGE_EXT.test(name)) {
      items.push({ kind: 'image', id: file[1], name, width: null, height: null });
    }
  }
  return items;
}

async function listChildrenViaEmbed(folderId, fetchImpl) {
  const res = await fetchImpl(`${EMBED_URL}?id=${encodeURIComponent(folderId)}`, {
    headers: { 'Accept-Language': 'en' },
  });
  if (!res.ok) throw new DriveError(`Drive folder view returned ${res.status}`, res.status);
  const html = await res.text();
  if (!html.includes('flip-entry') && !html.includes('folder-view')) {
    // A sign-in or error page, not the folder.
    throw new DriveError('Drive folder view did not return a folder', 502);
  }
  return parseEmbeddedFolder(html);
}

const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });

/**
 * Every image in the folder and its sub-folders, sub-folders after the
 * folder's own photos. Folders listed in `skipFolderIds` (other albums) are
 * left out. Uses the Drive API when `apiKey` is given, else the embedded view.
 */
export async function listAlbumPhotos(folderId, { apiKey, skipFolderIds = [], fetchImpl = fetch } = {}) {
  const listChildren = apiKey
    ? (id) => listChildrenViaApi(id, apiKey, fetchImpl)
    : (id) => listChildrenViaEmbed(id, fetchImpl);
  const skip = new Set(skipFolderIds);
  const seen = new Set([folderId]);
  const queue = [{ id: folderId, depth: 0 }];
  const photos = [];
  let foldersRead = 0;

  while (queue.length > 0 && foldersRead < MAX_FOLDERS && photos.length < MAX_PHOTOS) {
    const { id, depth } = queue.shift();
    foldersRead += 1;
    const children = await listChildren(id);

    children
      .filter((f) => f.kind === 'image')
      .sort(byName)
      .forEach(({ id: fileId, name, width, height }) => photos.push({ id: fileId, name, width, height }));

    if (depth < MAX_DEPTH) {
      children
        .filter((f) => f.kind === 'folder' && !skip.has(f.id) && !seen.has(f.id))
        .sort(byName)
        .forEach((f) => {
          seen.add(f.id);
          queue.push({ id: f.id, depth: depth + 1 });
        });
    }
  }

  return photos.slice(0, MAX_PHOTOS);
}

function send(res, status, body, cacheControl) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cacheControl);
  res.statusCode = status;
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return send(res, 405, { error: 'method_not_allowed' }, 'no-store');
  }

  const url = new URL(req.url, 'http://localhost');
  const album = findAlbum(url.searchParams.get('album') || '');
  if (!album) {
    return send(res, 404, { error: 'unknown_album' }, CACHE_ERROR);
  }

  const apiKey = process.env.GOOGLE_DRIVE_API_KEY || undefined;

  const cached = memoryCache.get(album.slug);
  if (cached && Date.now() - cached.at < MEMORY_TTL_MS) {
    return send(res, 200, cached.body, CACHE_OK);
  }

  try {
    const photos = await listAlbumPhotos(album.folderId, {
      apiKey,
      skipFolderIds: PHOTO_ALBUMS.filter((a) => a.slug !== album.slug).map((a) => a.folderId),
    });
    const body = { album: album.slug, source: apiKey ? 'api' : 'embed', count: photos.length, photos };
    memoryCache.set(album.slug, { at: Date.now(), body });
    return send(res, 200, body, CACHE_OK);
  } catch (err) {
    console.error(`[api/photos] ${album.slug}:`, err?.message || err);
    // Serve the last good list rather than an error if Drive hiccups.
    if (cached) return send(res, 200, cached.body, CACHE_ERROR);
    const status = err instanceof DriveError && err.status === 403 ? 'drive_forbidden' : 'drive_error';
    return send(res, 502, { error: status, album: album.slug }, CACHE_ERROR);
  }
}
