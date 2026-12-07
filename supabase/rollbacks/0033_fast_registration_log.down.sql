-- Rollback for 0033_fast_registration_log.sql
--
-- Puts back 0030's admin_registration_log(), which checks each log row with
-- _live_entry_email() one at a time. Same results, but slow: on production
-- (682 log rows, 7 Dec 2026) it took 10.5 s and Admin -> Activity hit the 8 s
-- statement timeout. Only roll back to rule 0033 out while debugging.
--
-- If the migration was applied with `supabase db push`, also mark it reverted:
--   npm run supabase -- migration repair --status reverted 0033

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
  v_q     text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_rows  jsonb;
  v_total integer;
  v_summary jsonb;
begin
  if not public.is_admin() then
    raise exception 'NOT_ADMIN' using errcode = '42501';
  end if;

  with logged as (
    select l.*,
           live.email is not null as has_live_entry,
           live.email as live_entry_email
      from public.registration_log l
      left join lateral (
        select public._live_entry_email(l.event_id, l.email, l.phone, l.first_name, l.last_name) as email
      ) live on true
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
  select (select count(*) from picked),
         coalesce((
           select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id desc)
             from (select * from picked
                    order by created_at desc, id desc
                    limit greatest(least(coalesce(p_limit, 100), 500), 1)
                   offset greatest(coalesce(p_offset, 0), 0)) x
         ), '[]'::jsonb)
    into v_total, v_rows;

  select jsonb_build_object(
           'total',      count(*),
           'failed',     count(*) filter (where l.status = 'FAILED'),
           'failed_24h', count(*) filter (where l.status = 'FAILED' and l.created_at > now() - interval '24 hours'),
           'ok_24h',     count(*) filter (where l.status = 'OK' and l.stage = 'SUBMIT' and l.created_at > now() - interval '24 hours'),
           'stuck',      (select count(distinct lower(f.email) || ' ' || public.runner_name_key(f.first_name, f.last_name))
                            from public.registration_log f
                           where f.event_id = p_event_id and f.status = 'FAILED' and f.email is not null
                             and public._live_entry_email(f.event_id, f.email, f.phone, f.first_name, f.last_name) is null)
         )
    into v_summary
    from public.registration_log l
   where l.event_id = p_event_id;

  return jsonb_build_object('total', v_total, 'rows', v_rows, 'summary', v_summary);
end $$;

comment on function public.admin_registration_log(text, text, text, text, boolean, integer, integer) is
  'Admin only. Pages through registration_log for an event, newest first. Each row carries has_live_entry and live_entry_email: the person holds a live entry (same name plus email or phone; email or phone alone when the row has no name, 0030). p_stuck_only: the latest failure of each person (email + name) who still has none. Also returns summary counts.';

revoke all on function public.admin_registration_log(text, text, text, text, boolean, integer, integer) from public, anon;
grant execute on function public.admin_registration_log(text, text, text, text, boolean, integer, integer) to authenticated;

commit;
