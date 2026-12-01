import { supabase } from '../supabaseClient';
import { LEGACY_ACCESS, normaliseAccess } from '../viewerAccess';

const isMissingFunction = (error) =>
  error?.code === 'PGRST202' || /Could not find the function/i.test(error?.message || '');

/**
 * The read-only runner list for one event, and what this login may see in it.
 * Admins and stats viewers only; the database checks, not this file.
 *
 *   access  get_runner_access() (migration 0031): which detail groups are
 *           switched on for this login in Admin -> Team.
 *   rows    list_runners(): the always-visible columns, `paid_entry`, and
 *           only the details switched on. Phone and email arrive masked by the
 *           database when they are off; the other details are not sent at all.
 *
 * Until 0031 is applied, falls back to 0023's list_registrations_basic()
 * (phone and email masked for everyone) and LEGACY_ACCESS. The access check
 * comes first, and only its answer decides which list to ask for: an older
 * list_runners() can exist on a database without 0031.
 */
export async function getRunners(eventId) {
  const accessRes = await supabase.rpc('get_runner_access');

  if (accessRes.error) {
    if (!isMissingFunction(accessRes.error)) throw accessRes.error;
    const { data, error } = await supabase.rpc('list_registrations_basic', { p_event_id: eventId });
    if (error) throw error;
    return {
      access: LEGACY_ACCESS,
      rows: (data || []).map((r) => ({ ...r, phone: r.phone_masked, email: r.email_masked })),
    };
  }

  const { data, error } = await supabase.rpc('list_runners', { p_event_id: eventId });
  if (error) throw error;
  return { access: normaliseAccess(accessRes.data), rows: data || [] };
}

/** Turn a runner-list failure into something worth showing a person. */
export function describeRunnersError(error) {
  const message = error?.message || '';
  if (isMissingFunction(error)) {
    return 'The runner list is not set up on the database yet. Apply migrations 0023 and 0031.';
  }
  if (error?.code === '42501') {
    return 'This account no longer has access to the runner list. Sign out and ask an organiser.';
  }
  if (/fetch|network/i.test(message)) {
    return 'Could not reach the server. Check your connection and press Refresh.';
  }
  return message || 'Could not load the runner list.';
}
