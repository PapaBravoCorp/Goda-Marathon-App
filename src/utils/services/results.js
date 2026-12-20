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
