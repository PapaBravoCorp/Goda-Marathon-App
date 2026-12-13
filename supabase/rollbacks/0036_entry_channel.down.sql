-- Rollback for 0036_entry_channel.sql.
--
-- Removes the WEBSITE / OFFLINE tag from registrations and registration_groups,
-- the trigger that sets it, and puts 0010's get_registration_groups() back.
-- Every tag is lost, including ones an organiser set by hand. No entry,
-- payment, bib or email is touched. The admin panel keeps working: it stops
-- showing the Offline badge and filter.

begin;

drop trigger if exists registrations_tag_offline_payment on public.registrations;
drop trigger if exists registration_groups_tag_offline_payment on public.registration_groups;
drop function if exists public._tag_offline_payment();

drop function if exists public.get_registration_groups(text);

create function public.get_registration_groups(p_event_id text)
returns table (
  id uuid,
  group_code text,
  captain_name text,
  captain_email text,
  captain_phone text,
  organisation_name text,
  participant_count integer,
  active_count integer,
  subtotal numeric,
  discount numeric,
  total numeric,
  coupon_code text,
  payment_status text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    g.id,
    g.group_code,
    trim(g.captain_first_name || ' ' || coalesce(g.captain_last_name, '')),
    g.captain_email,
    g.captain_phone,
    g.organisation_name,
    g.participant_count,
    (select count(*)::integer from public.registrations r
      where r.group_id = g.id and r.payment_status is distinct from 'CANCELLED'),
    g.subtotal, g.discount, g.total,
    g.coupon_code,
    g.payment_status,
    g.created_at
  from public.registration_groups g
  where (p_event_id is null or g.event_id = p_event_id)
    and public.is_admin()        -- SECURITY DEFINER: the check cannot be skipped
  order by g.created_at desc;
$$;

revoke all on function public.get_registration_groups(text) from public, anon;
grant execute on function public.get_registration_groups(text) to authenticated;

alter table public.registrations
  drop constraint if exists registrations_entry_channel_check;
alter table public.registration_groups
  drop constraint if exists registration_groups_entry_channel_check;

alter table public.registrations drop column if exists entry_channel;
alter table public.registration_groups drop column if exists entry_channel;

commit;
