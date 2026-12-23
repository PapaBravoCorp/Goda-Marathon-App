import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

/**
 * Shown when a page could not load its race details from the database.
 *
 * The pages used to fall back to a hardcoded copy of an old template instead
 * -- race day "Aug 9", a 2 km race, an August expo -- and show it as if it
 * were true. On 7 Dec, while Supabase was restricted for five hours, that is
 * what visitors saw and forwarded around. Saying plainly that the details did
 * not load is better than showing wrong ones.
 */
export default function DataLoadNotice({ what = 'the latest race details' }) {
  return (
    <div className="container" style={{ paddingTop: '16px' }}>
      <div
        role="alert"
        className="glass"
        style={{
          display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap',
          padding: '14px 18px', borderRadius: '12px', border: '1px solid var(--color-accent)',
        }}
      >
        <AlertTriangle size={20} style={{ color: 'var(--color-accent)', flexShrink: 0 }} aria-hidden="true" />
        <span style={{ flex: '1 1 220px' }}>
          We couldn&apos;t load {what} just now. Please try again in a minute.
        </span>
        <button
          type="button"
          className="btn btn-outline"
          onClick={() => window.location.reload()}
          style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}
        >
          <RefreshCw size={16} aria-hidden="true" /> Try again
        </button>
      </div>
    </div>
  );
}
