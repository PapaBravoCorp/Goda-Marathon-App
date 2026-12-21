import { supabase } from '../supabaseClient';

/**
 * Published results of an event, every finisher in one read. Empty until an
 * organiser publishes them (events.results_published).
 *
 * Throws when they could not be loaded: "not published yet" and "we could not
 * reach the database" are different things to tell a runner on race night.
 */
export const getPublishedResults = async (eventId) => {
  const { data, error } = await supabase.rpc('get_published_results', { p_event_id: eventId });
  if (error) throw error;
  return data || [];
};

/**
 * Admin: how many results are loaded, published or not. Null when the table
 * does not exist yet (migration 0037) or could not be read.
 */
export const countResults = async (eventId) => {
  const { count, error } = await supabase
    .from('race_results')
    .select('id', { count: 'exact', head: true })
    .eq('event_id', eventId);
  if (error) {
    console.error('Error counting results', error);
    return null;
  }
  return count ?? null;
};
