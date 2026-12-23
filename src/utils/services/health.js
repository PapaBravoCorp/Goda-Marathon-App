import { supabase } from '../supabaseClient';

/**
 * Admin -> Health (migration 0034): the five-minute health checks, the alert
 * settings, and visitors' errors. Admin session required for all of it.
 */

const notDeployed = (error) =>
  error?.code === 'PGRST202' || /Could not find the function/i.test(error?.message || '');

function raise(error, what) {
  if (notDeployed(error)) {
    const missing = new Error(`${what} is not set up yet: apply supabase/migrations/0034_site_health.sql.`);
    missing.code = 'NOT_DEPLOYED';
    throw missing;
  }
  throw error;
}

/** `{ settings, last_run, checks, runs, alerts }` */
export async function getHealthStatus() {
  const { data, error } = await supabase.rpc('admin_health_status');
  if (error) raise(error, 'Health');
  return data;
}

/** Runs every check now. Results land in getHealthStatus() within about 20 seconds. */
export async function runHealthChecksNow() {
  const { data, error } = await supabase.rpc('admin_run_health_check');
  if (error) raise(error, 'Health');
  return data;
}

/**
 * Who gets alerts (empty list = every admin), and pausing them.
 * Pass only what changes: { alertEmails }, { mutedUntil }, or { unmute: true }.
 */
export async function updateHealthSettings({ alertEmails, mutedUntil, unmute } = {}) {
  const { data, error } = await supabase.rpc('admin_update_health_settings', {
    p_alert_emails: alertEmails ?? null,
    p_enabled: null,
    p_muted_until: mutedUntil ?? null,
    p_unmute: !!unmute,
  });
  if (error) raise(error, 'Health');
  return data;
}

/** `{ total, visitors, groups[] }` for the last `hours`, one group per distinct error. */
export async function getSiteErrors(hours = 24) {
  const { data, error } = await supabase.rpc('admin_site_errors', { p_hours: hours, p_limit: 50 });
  if (error) raise(error, 'Visitor errors');
  return data || { total: 0, visitors: 0, groups: [] };
}
