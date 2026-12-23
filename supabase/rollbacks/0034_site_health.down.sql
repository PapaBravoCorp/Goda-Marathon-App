-- Rollback for 0034_site_health.sql
--
-- Removes the health checks, their schedules and the watchdog; the visitors'
-- error log (site_errors, log_site_error, admin_site_errors) and everything it
-- holds; the copy of the Resend key in Vault; and puts back 0033's
-- admin_registration_log(), whose rows say only whether a person has a live
-- entry, not whether it is paid.
--
-- Deploy the frontend from before 0034 first, or Admin -> Health stops loading
-- (the rest of the site keeps working: error reports fail quietly).
-- Also delete the edge function: npm run supabase -- functions delete health-check
--
-- If the migration was applied with `supabase db push`, also mark it reverted:
--   npm run supabase -- migration repair --status reverted 0034

begin;

-- ── Schedules ───────────────────────────────────────────────────────────────
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'goda-health-check') then
      perform cron.unschedule('goda-health-check');
    end if;
    if exists (select 1 from cron.job where jobname = 'goda-health-watchdog') then
      perform cron.unschedule('goda-health-watchdog');
    end if;
  end if;
  if to_regclass('vault.secrets') is not null then
    execute 'delete from vault.secrets where name = $1' using 'health_alert_resend_key';
  end if;
end $$;

-- ── Functions ───────────────────────────────────────────────────────────────
drop function if exists public.admin_update_health_settings(text[], boolean, timestamptz, boolean);
drop function if exists public.admin_run_health_check();
drop function if exists public.admin_health_status();
drop function if exists public.health_watchdog();
drop function if exists public.health_invoke(text);
drop function if exists public.health_sync_settings(text, text, text);
drop function if exists public.health_record_alert(text, text, text, text[], boolean, text, text);
drop function if exists public.record_health_run(text, timestamptz, jsonb);
drop function if exists public.health_db_checks();
drop function if exists public._ist(timestamptz);
drop function if exists public._health_recipients();
drop function if exists public._health_check(text, text, text, text, text, text, text, jsonb);
drop function if exists public._health_stage_rank(text);
drop function if exists public.admin_site_errors(integer, integer);
drop function if exists public.log_site_error(jsonb);
drop function if exists public._site_error_fingerprint(text, text, text);

-- ── Tables ──────────────────────────────────────────────────────────────────
drop table if exists public.health_alerts;
drop table if exists public.health_checks;
drop table if exists public.health_runs;
drop table if exists public.health_state;
drop table if exists public.health_settings;
drop table if exists public.site_errors;

-- ── 0033's Activity function ────────────────────────────────────────────────
create or replace function public.admin_registration_log(
  p_event_id   text,
  p_status     text    default null,
  p_stage      text    default null,
  p_search     text    default null,
  p_stuck_only boolean default false,
  p_limit      integer default 100,
  p_offset     integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_q      text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception 'NOT_ADMIN' using errcode = '42501';
  end if;

  -- MATERIALIZED matters: without it Postgres may inline these CTEs into the
  -- correlated subquery and redo the keys for every pair, which is the
  -- slowness this migration removes.
  with live as materialized (
    select lower(r.email)                                     as e,
           public._phone10(r.phone)                           as p10,
           public.runner_name_key(r.first_name, r.last_name)  as nk,
           1                                                  as pref
      from public.registrations r
     where r.event_id = p_event_id
       and r.payment_status is distinct from 'CANCELLED'
    union all
    select lower(g.captain_email),
           public._phone10(g.captain_phone),
           public.runner_name_key(g.captain_first_name, g.captain_last_name),
           2
      from public.registration_groups g
     where g.event_id = p_event_id
       and g.payment_status is distinct from 'CANCELLED'
  ),
  keys as materialized (
    select l.id,
           lower(l.email)                                     as e,
           public._phone10(l.phone)                           as p10,
           public.runner_name_key(l.first_name, l.last_name)  as nk
      from public.registration_log l
     where l.event_id = p_event_id
  ),
  matched as materialized (
    select k.id, k.nk,
           (select lv.e
              from live lv
             where (k.nk = '' or lv.nk = k.nk)
               and (lv.e = k.e or (k.p10 is not null and lv.p10 = k.p10))
             order by (lv.e = k.e) desc, lv.pref
             limit 1) as live_email
      from keys k
  ),
  logged as (
    select l.*,
           m.live_email is not null as has_live_entry,
           m.live_email             as live_entry_email
      from public.registration_log l
      join matched m on m.id = l.id
     where l.event_id = p_event_id
       and (p_status is null or l.status = upper(p_status))
       and (p_stage is null or l.stage = upper(p_stage))
       and (v_q is null
            or lower(coalesce(l.email, '')) like '%' || v_q || '%'
            or lower(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')) like '%' || v_q || '%'
            or coalesce(l.phone, '') like '%' || v_q || '%'
            or lower(coalesce(l.code, '')) like '%' || v_q || '%'
            or lower(coalesce(l.client_id, '')) = v_q
            or lower(coalesce(l.error_message, '')) like '%' || v_q || '%')
  ),
  picked as (
    select * from logged
     where not p_stuck_only
    union all
    select * from (
      select distinct on (lower(email), public.runner_name_key(first_name, last_name)) *
        from logged
       where p_stuck_only and status = 'FAILED' and email is not null and not has_live_entry
       order by lower(email), public.runner_name_key(first_name, last_name), created_at desc
    ) s
  )
  select jsonb_build_object(
           'total', (select count(*) from picked),
           'rows',  coalesce((
                      select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id desc)
                        from (select * from picked
                               order by created_at desc, id desc
                               limit greatest(least(coalesce(p_limit, 100), 500), 1)
                              offset greatest(coalesce(p_offset, 0), 0)) x
                    ), '[]'::jsonb),
           'summary', (
             select jsonb_build_object(
                      'total',      count(*),
                      'failed',     count(*) filter (where l.status = 'FAILED'),
                      'failed_24h', count(*) filter (where l.status = 'FAILED' and l.created_at > now() - interval '24 hours'),
                      'ok_24h',     count(*) filter (where l.status = 'OK' and l.stage = 'SUBMIT' and l.created_at > now() - interval '24 hours'),
                      'stuck',      count(distinct lower(l.email) || ' ' || m.nk)
                                      filter (where l.status = 'FAILED' and l.email is not null and m.live_email is null)
                    )
               from public.registration_log l
               join matched m on m.id = l.id
              where l.event_id = p_event_id)
         )
    into v_result;

  return v_result;
end $$;

comment on function public.admin_registration_log(text, text, text, text, boolean, integer, integer) is
  'Admin only. Pages through registration_log for an event, newest first. Each row carries has_live_entry and live_entry_email: the person holds a live entry (same name plus email or phone; email or phone alone when the row has no name, 0030). p_stuck_only: the latest failure of each person (email + name) who still has none. Also returns summary counts. Matches all rows in one pass (0033).';

revoke all on function public.admin_registration_log(text, text, text, text, boolean, integer, integer) from public, anon;
grant execute on function public.admin_registration_log(text, text, text, text, boolean, integer, integer) to authenticated;

commit;
