import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import Seo from '../components/Seo';
import { DEFAULT_HERO_IMAGE } from '../components/HeroImage';
import { driveDownloadUrl, driveThumbnailUrl } from '../utils/photoAlbums';
import { getPublishedPhotoAlbums } from '../utils/services/photoAlbums';
import { useSiteSettings } from '../utils/useSiteSettings';
import NotFound from './NotFound';
import './PastEvents.css';
import './Photos.css';

/**
 * Event photos, straight from the photographers' Google Drive folders.
 *
 * The albums (tabs) are managed in Admin -> Photos, which can also switch the
 * whole page off. /api/photos lists a folder (cached for an hour) and each
 * tile loads Drive's own resized thumbnail, so nothing is stored in Supabase.
 * The page is a plain photo grid: no Drive screens, no file names.
 */

// Tiles added each time the visitor nears the bottom, so a phone on mobile
// data never loads hundreds of thumbnails at once.
const PAGE_SIZE = 60;

// One fetch per album per visit; switching tabs back is instant.
const albumCache = new Map();

async function loadAlbum(folderId) {
  if (albumCache.has(folderId)) return albumCache.get(folderId);
  const res = await fetch(`/api/photos?folder=${encodeURIComponent(folderId)}`);
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  if (!res.ok || !Array.isArray(body?.photos)) {
    throw new Error(body?.error || `status_${res.status}`);
  }
  albumCache.set(folderId, body.photos);
  return body.photos;
}

function Lightbox({ photos, index, onClose, onNext, onPrev }) {
  const closeRef = useRef(null);
  const touchX = useRef(null);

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

  // Swipe left or right on a phone.
  const onTouchStart = (e) => { touchX.current = e.touches[0].clientX; };
  const onTouchEnd = (e) => {
    if (touchX.current === null) return;
    const dx = e.changedTouches[0].clientX - touchX.current;
    touchX.current = null;
    if (Math.abs(dx) < 50) return;
    if (dx < 0) onNext(); else onPrev();
  };

  return (
    <div
      className="ph-lightbox"
      data-theme="dark"
      onClick={onClose}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      role="dialog"
      aria-modal="true"
      aria-label="Photo viewer"
    >
      <div className="ph-lightbox-bar" onClick={(e) => e.stopPropagation()}>
        <span className="ph-lightbox-count">{index + 1} / {photos.length}</span>
        <div className="ph-lightbox-tools">
          <a
            className="ph-lightbox-btn"
            href={driveDownloadUrl(photo.id)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Download full-size photo"
            title="Download"
          >
            <Download size={20} />
          </a>
          <button ref={closeRef} type="button" className="ph-lightbox-btn" onClick={onClose} aria-label="Close viewer" title="Close">
            <X size={22} />
          </button>
        </div>
      </div>

      {photos.length > 1 && (
        <>
          <button
            type="button"
            className="pe-lightbox-nav ph-lightbox-prev"
            onClick={(e) => { e.stopPropagation(); onPrev(); }}
            aria-label="Previous photo"
          >
            <ChevronLeft size={26} />
          </button>
          <button
            type="button"
            className="pe-lightbox-nav ph-lightbox-next"
            onClick={(e) => { e.stopPropagation(); onNext(); }}
            aria-label="Next photo"
          >
            <ChevronRight size={26} />
          </button>
        </>
      )}

      {/* key: a fresh <img> per photo, so the previous one never lingers while the
          next loads. The small thumbnail the grid already has shows behind it. */}
      <div className="ph-lightbox-stage" key={photo.id}>
        <img
          className="ph-lightbox-img"
          src={driveThumbnailUrl(photo.id, 1600)}
          alt={`GODA 2026 photo ${index + 1}`}
          referrerPolicy="no-referrer"
          onClick={(e) => e.stopPropagation()}
          style={{ backgroundImage: `url("${driveThumbnailUrl(photo.id, 400)}")` }}
        />
      </div>
    </div>
  );
}

function PhotoTile({ photo, index, onOpen }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <button
      type="button"
      className={`ph-tile ${loaded ? 'is-loaded' : ''}`}
      onClick={() => onOpen(index)}
      aria-label={`View photo ${index + 1}`}
    >
      <img
        src={driveThumbnailUrl(photo.id, 400)}
        srcSet={`${driveThumbnailUrl(photo.id, 400)} 400w, ${driveThumbnailUrl(photo.id, 800)} 800w`}
        sizes="(max-width: 639px) 34vw, (max-width: 1023px) 25vw, 20vw"
        alt=""
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)}
      />
    </button>
  );
}

/** One album. Keyed by slug, so switching albums starts it fresh. */
function AlbumView({ album }) {
  const [state, setState] = useState({ status: 'loading', photos: [] });
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [lightboxIndex, setLightboxIndex] = useState(null);
  const sentinelRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    loadAlbum(album.folder_id)
      .then((photos) => {
        if (!cancelled) setState({ status: 'ready', photos });
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('[photos] album failed:', err);
        setState({ status: 'error', photos: [] });
      });
    return () => { cancelled = true; };
  }, [album.folder_id]);

  const { photos } = state;
  const hasMore = visible < photos.length;

  // Load the next batch as the visitor scrolls near the end of the grid.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setVisible((v) => v + PAGE_SIZE);
      },
      { rootMargin: '800px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, visible]);

  const closeLightbox = useCallback(() => setLightboxIndex(null), []);
  const go = useCallback((step) => {
    if (photos.length === 0 || lightboxIndex === null) return;
    const n = (lightboxIndex + step + photos.length) % photos.length;
    setLightboxIndex(n);
    setVisible((v) => Math.max(v, Math.ceil((n + 1) / PAGE_SIZE) * PAGE_SIZE));
  }, [photos.length, lightboxIndex]);
  const next = useCallback(() => go(1), [go]);
  const prev = useCallback(() => go(-1), [go]);

  if (state.status === 'loading') {
    return (
      <div className="ph-grid" aria-busy="true" aria-label="Loading photos">
        {Array.from({ length: 15 }).map((_, i) => <div key={i} className="ph-tile ph-tile--skeleton" />)}
      </div>
    );
  }

  if (state.status === 'error' || photos.length === 0) {
    return (
      <p className="ph-message text-muted">
        {state.status === 'error'
          ? 'These photos could not be loaded just now. Please try again in a few minutes.'
          : 'Photos for this album are on their way. Check back soon.'}
      </p>
    );
  }

  return (
    <>
      <div className="ph-grid">
        {photos.slice(0, visible).map((photo, i) => (
          <PhotoTile key={photo.id} photo={photo} index={i} onOpen={setLightboxIndex} />
        ))}
      </div>
      {hasMore && <div ref={sentinelRef} className="ph-sentinel" aria-hidden="true" />}

      {lightboxIndex !== null && (
        <Lightbox photos={photos} index={lightboxIndex} onClose={closeLightbox} onNext={next} onPrev={prev} />
      )}
    </>
  );
}

export default function Photos() {
  const [searchParams, setSearchParams] = useSearchParams();
  const settings = useSiteSettings();
  const [albums, setAlbums] = useState(null);

  useEffect(() => {
    let cancelled = false;
    getPublishedPhotoAlbums().then((list) => { if (!cancelled) setAlbums(list); });
    return () => { cancelled = true; };
  }, []);

  // Switched off in Admin -> Photos: the page is gone, as if it never existed.
  if (settings?.photos_page_enabled === false) return <NotFound />;

  const album = albums
    ? albums.find((a) => a.slug === searchParams.get('album')) || albums[0]
    : null;

  const selectAlbum = (slug) => {
    if (slug !== album?.slug) setSearchParams({ album: slug });
  };

  return (
    <div className="ph-page">
      <Seo
        title="Photos"
        description="Photos from the GODA Epic Trail Run in the Gangapur Backwaters near Nashik. Find yourself on the trail and download your photos."
        image={DEFAULT_HERO_IMAGE}
      />

      <header className="ph-header">
        <h1 className="ph-title">GODA 2026 Photos</h1>
        <p className="ph-subtitle text-muted">20 December 2026 · Gangapur Backwaters, Nashik</p>
      </header>

      {albums && albums.length > 1 && (
        <nav className="ph-tabs" aria-label="Photo albums">
          {albums.map((a) => (
            <button
              key={a.slug}
              type="button"
              className={`ph-tab ${a.slug === album?.slug ? 'is-active' : ''}`}
              onClick={() => selectAlbum(a.slug)}
              aria-current={a.slug === album?.slug ? 'true' : undefined}
            >
              {a.label}
            </button>
          ))}
        </nav>
      )}

      {!albums ? (
        <div className="ph-grid" aria-busy="true" aria-label="Loading photos">
          {Array.from({ length: 15 }).map((_, i) => <div key={i} className="ph-tile ph-tile--skeleton" />)}
        </div>
      ) : album ? (
        <AlbumView key={album.folder_id} album={album} />
      ) : (
        <p className="ph-message text-muted">Photos are on their way. Check back soon.</p>
      )}
    </div>
  );
}
