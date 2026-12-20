import { useEffect, useState } from 'react';
import { getCurrentEvent } from './services/events';
import { getPublishedResults } from './services/results';
import { CURRENT_EVENT } from './constants';

// Kept for the visit, so going from the results to a certificate and back does
// not fetch the same list again. A reload picks up corrections.
let loaded = null;

async function load() {
  const event = await getCurrentEvent();
  const results = await getPublishedResults(event?.id || CURRENT_EVENT.slug);
  const value = { event, results };
  if (results.length > 0) loaded = value;
  return value;
}

/**
 * The current event's published results:
 * { status: 'loading' | 'ready' | 'error', event, results }.
 */
export function useRaceResults() {
  const [state, setState] = useState(() => (
    loaded ? { status: 'ready', ...loaded } : { status: 'loading', event: null, results: [] }
  ));

  useEffect(() => {
    if (loaded) return undefined;
    let live = true;
    load().then(
      value => { if (live) setState({ status: 'ready', ...value }); },
      error => {
        console.error('Error loading results', error);
        if (live) setState({ status: 'error', event: null, results: [] });
      },
    );
    return () => { live = false; };
  }, []);

  return state;
}
