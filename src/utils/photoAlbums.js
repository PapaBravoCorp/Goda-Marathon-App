/**
 * GODA 2026 photo albums, served straight from Google Drive.
 *
 * Each album is a Drive folder the photographers shared with "Anyone with the
 * link can view". Nothing is copied into Supabase Storage: /api/photos lists a
 * folder with the Drive API and the page loads Drive's own resized thumbnails.
 *
 * To add, rename or reorder an album, edit this list. The slug goes in the URL
 * (/photos?album=<slug>), so keep it short and stable once shared.
 *
 * Sub-folders are included in their album, except a folder that is itself an
 * album here (the "edits" folder sits inside the Vibecam folder, and would
 * otherwise appear twice).
 */
export const PHOTO_ALBUMS = [
  { slug: 'vibecam', label: 'Vibecam', folderId: '1GXKgWEhNSS0lsmfLr8koflAI_N2T9zXq' },
  { slug: 'dhurvesh-more', label: 'Dhurvesh More', folderId: '1LRemL4osJ7c332ynvnuUlgWcUxZOcmOn' },
  { slug: 'edits', label: 'Edits', folderId: '1b4KCCXvpBAyiyUMC2ZYSDhSiFeU8IRp6' },
  { slug: 'goda-trail', label: 'Goda Trail', folderId: '1E6Vf_0U75HoGbY9am1V0znSsIO_XpeoJ' },
];

export const findAlbum = (slug) => PHOTO_ALBUMS.find((a) => a.slug === slug);

export const driveFolderUrl = (folderId) => `https://drive.google.com/drive/folders/${folderId}`;

// Drive resizes on its side, so a phone never downloads the ~20 MB originals.
export const driveThumbnailUrl = (fileId, width = 800) =>
  `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w${width}`;

export const driveFileUrl = (fileId) => `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;

export const driveDownloadUrl = (fileId) =>
  `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileId)}`;

// Drive's own thumbnail grid, used when the API route is not set up yet or fails.
export const driveEmbedUrl = (folderId) =>
  `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#grid`;
