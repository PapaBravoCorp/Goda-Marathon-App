-- 0033_fast_registration_log.sql
--
-- Already applied to production on 7 Dec 2026 (12:27 IST). Safe to re-run.
--
-- Run after 0030. Admin -> Activity failed with "canceling statement due to
-- statement timeout".
--
-- 0030's admin_registration_log() called _live_entry_email() once per log row,
-- and again per FAILED row for the summary's "stuck" count. Each call scanned
-- every registration and group of the event and ran the regex helpers
-- (_phone10, runner_name_key) on each one. At 682 log rows and ~420 entries
-- that took 10.5 s, past the 8 s statement timeout of the authenticated role,
-- and it grew with every new log row.
--
-- The live entries and the log rows now get their keys (email, last-10-digit
-- phone, name key) once each, and are matched in one pass. 0.07 s on the same
-- data. The matching rules and the output are unchanged: same event, not
-- CANCELLED, same runner name (any name when the log row has none), and same
-- email or same phone; an email match is preferred, then a registration over
-- a group captain. Checked against 0030's version on production data for five
-- filter combinations: identical results.
--
-- Replaces admin_registration_log() only. _live_entry_email() stays for
-- anything that checks a single person. Rollback:
-- supabase/rollbacks/0033_fast_registration_log.down.sql

begin;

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
