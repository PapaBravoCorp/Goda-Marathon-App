import { supabase } from '../supabaseClient';

/**
 * Admin -> Team: the view-only logins and what each may see in the Runners
 * tab (migration 0031). Admins only; the database refuses anyone else.
 *
 * Adding or removing a login is not done here: creating one needs the
 * service key, which the browser never has (README, "Stats viewers").
 */
export async function listViewers() {
  const { data, error } = await supabase.rpc('list_stats_viewers');
  if (error) throw error;
  return data || [];
}

/**
 * Change one or more settings for one viewer. `changes` uses the
 * stats_viewers column names ({ show_phone: true }, { active: false }); any
 * setting left out stays as it is. Returns the viewer's row as now saved.
 */
export async function setViewerAccess(userId, changes) {
  const args = { p_user_id: userId };
  for (const [column, value] of Object.entries(changes)) {
    if (typeof value === 'boolean') args[`p_${column}`] = value;
  }
  const { data, error } = await supabase.rpc('set_stats_viewer_access', args);
  if (error) throw error;
  return data;
}

/** Turn a Team failure into something worth showing a person. */
export function describeTeamError(error) {
  const message = error?.message || '';
  if (error?.code === 'PGRST202' || /Could not find the function/i.test(message)) {
    return 'Team access is not set up on the database yet. Apply migration 0031_viewer_field_access.sql.';
  }
  if (error?.code === '42501') {
    return 'Only an admin can change team access. Sign in again.';
  }
  if (error?.code === 'P0002') {
    return 'That login is no longer a viewer. Press Refresh.';
  }
  if (/fetch|network/i.test(message)) {
    return 'Could not reach the server. Check your connection and try again.';
  }
  return message || 'Could not save the change.';
}
