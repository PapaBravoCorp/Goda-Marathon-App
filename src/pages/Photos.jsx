import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Camera, ChevronLeft, ChevronRight, Download, ExternalLink, ImageOff, X } from 'lucide-react';
import Seo from '../components/Seo';
import { HeroImage, DEFAULT_HERO_IMAGE } from '../components/HeroImage';
import {
  PHOTO_ALBUMS,
  findAlbum,
  driveDownloadUrl,
  driveEmbedUrl,
  driveFileUrl,
  driveFolderUrl,
  driveThumbnailUrl,
} from '../utils/photoAlbums';
import './PastEvents.css';
import './Photos.css';

/**
 * GODA 2026 photos, straight from the photographers' Google Drive folders.
 *
 * /api/photos lists a folder (cached for an hour) and each tile loads Drive's
 * own resized thumbnail, so nothing is stored in Supabase. Until the Drive API
 * key is set, or if Drive fails, the album falls back to Drive's embedded
 * folder view, so the page never shows nothing.
 */

// Tiles added per "Show more", so a phone on mobile data is not asked to load
// hundreds of thumbnails at once.
const PAGE_SIZE = 48;

// One fetch per album per visit; switching tabs back is instant.
const albumCache = new Map();

async function loadAlbum(slug) {
  if (albumCache.has(slug)) return albumCache.get(slug);
  const res = await fetch(`/api/photos?album=${encodeURIComponent(slug)}`);
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok || !Array.isArray(body?.photos)) {
    throw new Error(body?.error || `status_${res.status}`);
  }
  albumCache.set(slug, body.photos);
  return body.photos;
}

function Lightbox({ photos, index, onClose, onNext, onPrev }) {
  const closeRef = useRef(null);

  useEffect(() => {
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    const prevOverflow = document.body.style.overflow;
    const prevPadding = document.body.style.paddingRight;
    document.body.style.overflow = 'hidden';
    if (scrollbar > 0) document.body.style.paddingRight = `${scrollbar}px`;
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.style.paddingRight = prevPadding;
    };
  }, []);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') onNext();
      if (e.key === 'ArrowLeft') onPrev();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, onNext, onPrev]);

  const photo = photos[index];
  if (!photo) return null;

  return (
    <div className="pe-lightbox" data-theme="dark" onClick={onClose} role="dialog" aria-modal="true" aria-label="Photo viewer">
      <div className="pe-lightbox-content" onClick={(e) => e.stopPropagation()}>
        <button ref={closeRef} className="pe-lightbox-close" onClick={onClose} aria-label="Close viewer">
          <X size={20} />
        </button>

        {photos.length > 1 && (
          <>
            <button className="pe-lightbox-nav pe-lightbox-prev" onClick={onPrev} aria-label="Previous photo">
              <ChevronLeft size={24} />
            </button>
            <button className="pe-lightbox-nav pe-lightbox-next" onClick={onNext} aria-label="Next photo">
              <ChevronRight size={24} />
            </button>
          </>
        )}

        {/* key: a new <img> per photo, so the previous one never lingers while the next loads. */}
        <img key={photo.id} src={driveThumbnailUrl(photo.id, 1600)} alt={`GODA 2026 photo ${index + 1}`} referrerPolicy="no-referrer" />

        <div className="pe-lightbox-caption">
          <span className="pe-lightbox-count">{index + 1} of {photos.length}</span>
          <a className="ph-lightbox-action" href={driveFileUrl(photo.id)} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={16} aria-hidden="true" /> Open in Drive
          </a>
          <a className="ph-lightbox-action" href={driveDownloadUrl(photo.id)} target="_blank" rel="noopener noreferrer">
            <Download size={16} aria-hidden="true" /> Download original
          </a>
        </div>
      </div>
    </div>
  );
}

function PhotoTile({ photo, index, onOpen }) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const ratio = photo.width && photo.height ? `${photo.width} / ${photo.height}` : '3 / 2';

  // Drive sometimes refuses thumbnails under heavy load. Keep the photo reachable.
  if (failed) {
    return (
      <a
        className="pe-gallery-item ph-tile-failed"
        style={{ aspectRatio: ratio }}
        href={driveFileUrl(photo.id)}
        target="_blank"
        rel="noopener noreferrer"
      >
        <ImageOff size={22} aria-hidden="true" />
        <span>Open photo {index + 1} in Drive</span>
      </a>
    );
  }

  return (
    <button
      type="button"
      className="pe-gallery-item"
      onClick={() => onOpen(index)}
      aria-label={`View photo ${index + 1}`}
    >
      <span className="ph-tile-frame" style={{ aspectRatio: ratio }}>
        {!loaded && <span className="pe-gallery-skeleton ph-tile-skeleton" aria-hidden="true" />}
        <img
          src={driveThumbnailUrl(photo.id, 800)}
          alt={`GODA 2026 photo ${index + 1}`}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
          style={{ opacity: loaded ? 1 : 0 }}
        />
      </span>
    </button>
  );
}

function DriveFolderFallback({ album }) {
  return (
    <div className="ph-fallback">
      <iframe
        src={driveEmbedUrl(album.folderId)}
        title={`${album.label} photos on Google Drive`}
        loading="lazy"
      />
      <p className="text-muted">
        <a href={driveFolderUrl(album.folderId)} target="_blank" rel="noopener noreferrer">
          Open the {album.label} folder in Google Drive
        </a>
      </p>
    </div>
  );
}

/** One album. Keyed by slug, so switching albums starts it fresh. */
function AlbumView({ album }) {
  const [state, setState] = useState({ status: 'loading', photos: [] });
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [lightboxIndex, setLightboxIndex] = useState(null);

  useEffect(() => {
    let cancelled = false;
    loadAlbum(album.slug)
      .then((photos) => {
        if (!cancelled) setState({ status: 'ready', photos });
      })
      .catch((err) => {
        if (cancelled) return;
        if (err?.message !== 'not_configured') console.error('[photos] album failed:', err);
        setState({ status: 'fallback', photos: [] });
      });
    return () => { cancelled = true; };
  }, [album.slug]);

  const { photos } = state;
  const shown = photos.slice(0, visible);

  const closeLightbox = useCallback(() => setLightboxIndex(null), []);
  const go = useCallback((step) => {
    if (photos.length === 0 || lightboxIndex === null) return;
    const n = (lightboxIndex + step + photos.length) % photos.length;
    setLightboxIndex(n);
    // Paging past the loaded tiles in the viewer loads the next batch too.
    setVisible((v) => Math.max(v, Math.ceil((n + 1) / PAGE_SIZE) * PAGE_SIZE));
  }, [photos.length, lightboxIndex]);
  const next = useCallback(() => go(1), [go]);
  const prev = useCallback(() => go(-1), [go]);

  if (state.status === 'loading') {
    return (
      <div className="pe-gallery" aria-busy="true" aria-label="Loading photos">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="pe-gallery-item pe-gallery-item--skeleton" />
        ))}
      </div>
    );
  }

  if (state.status === 'fallback') return <DriveFolderFallback album={album} />;

  if (photos.length === 0) {
    return (
      <div className="pe-empty-state">
        <ImageOff size={48} />
        <p>No photos in this album yet.</p>
        <p className="text-muted" style={{ fontSize: '0.9rem' }}>
          The photographers are still uploading. Check back soon.
        </p>
      </div>
    );
  }

  return (
    <>
      <p className="ph-count text-muted">
        {photos.length} photos ·{' '}
        <a href={driveFolderUrl(album.folderId)} target="_blank" rel="noopener noreferrer">
          open the folder in Google Drive
        </a>
      </p>

      <div className="pe-gallery">
        {shown.map((photo, i) => (
          <PhotoTile key={photo.id} photo={photo} index={i} onOpen={setLightboxIndex} />
        ))}
      </div>

      {visible < photos.length && (
        <div className="ph-more">
          <button type="button" className="btn btn-outline" onClick={() => setVisible((v) => v + PAGE_SIZE)}>
            Show more photos
          </button>
          <span className="text-muted">Showing {shown.length} of {photos.length}</span>
        </div>
      )}

      {lightboxIndex !== null && (
        <Lightbox photos={photos} index={lightboxIndex} onClose={closeLightbox} onNext={next} onPrev={prev} />
      )}
    </>
  );
}

export default function Photos() {
  const [searchParams, setSearchParams] = useSearchParams();
  const album = findAlbum(searchParams.get('album')) || PHOTO_ALBUMS[0];

  const selectAlbum = (slug) => {
    if (slug !== album.slug) setSearchParams({ album: slug });
  };

  return (
    <div className="past-events-page">
      <Seo
        title="GODA 2026 Photos"
        description="Photos from the GODA Epic Trail Run 2026 in the Gangapur Backwaters near Nashik. Find yourself on the trail and download your photos."
        image={DEFAULT_HERO_IMAGE}
      />

      <div className="pe-hero" data-theme="dark">
        <HeroImage src={DEFAULT_HERO_IMAGE} className="pe-hero-bg" sizes="(max-width: 767px) 200vw, 100vw" />
        <div className="pe-hero-overlay" />
        <div className="pe-hero-content">
          <div className="pe-hero-badge">
            <Camera size={14} />
            20 December 2026
          </div>
          <h1 className="pe-hero-title">
            GODA 2026 <span className="accent-text">Photos</span>
          </h1>
          <p className="pe-hero-subtitle">
            Find yourself on the trail. Tap a photo to see it large, open it in Google Drive or download the original.
          </p>
        </div>
      </div>

      <nav className="pe-year-nav" aria-label="Photo albums">
        {PHOTO_ALBUMS.map((a) => (
          <button
            key={a.slug}
            type="button"
            className={`pe-year-pill ${a.slug === album.slug ? 'active' : ''}`}
            onClick={() => selectAlbum(a.slug)}
            aria-current={a.slug === album.slug ? 'true' : undefined}
          >
            {a.label}
          </button>
        ))}
      </nav>

      <div className="container">
        <div className="pe-event-section pe-fade-in" key={album.slug}>
          <AlbumView key={album.slug} album={album} />
        </div>
      </div>
    </div>
  );
}
