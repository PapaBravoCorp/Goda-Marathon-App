-- 0036_entry_channel.sql
--
-- Tags every entry, and every group entry, with where its money came from:
--
--   WEBSITE  entered and paid on the site: a Razorpay payment, or a code that
--            took the fee to zero. The default, so create_registration() and
--            create_group_registration() need no change.
--   OFFLINE  paid outside the site: cash, UPI to the organisers, a club
--            paying by hand. Entries an organiser adds or marks paid.
--
-- Kept apart so registration money can be reconciled: Razorpay settles
-- WEBSITE money, OFFLINE money arrives some other way.
--
-- Set automatically: when an entry with a fee above zero becomes PAID without
-- a Razorpay payment id (pay_...), it is tagged OFFLINE. That is what Mark
-- Paid, the status toggle and the group Mark Paid in the admin panel do. An
-- update that changes the tag itself is left alone, and the tag can be
-- corrected afterwards in Edit Registration (e.g. a Razorpay payment whose
-- webhook never arrived, confirmed and marked paid by hand). Setting it to
-- the value it already has cannot be told apart from not setting it, so the
-- admin form sends the tag only when the organiser changes it.
--
-- Existing rows, on the first run only (by the same rule): PAID, fee above
-- zero, no pay_... id -> OFFLINE. On 13 Dec 2026 that was group GRP01023
-- (Aniee's Fitness Hub, 9 runners) and three solo entries marked paid by hand
-- after their online payment failed or was closed. A re-run never overwrites
-- a tag an organiser has changed since.
--
-- get_registration_groups() gains an entry_channel column, so Admin ->
-- Groups can show it. Its return type changes, so it is dropped and
-- recreated with 0010's grants.
--
-- Additive. Run BEFORE deploying the matching frontend; the current frontend
-- ignores the new column. Rollback: supabase/rollbacks/0036_entry_channel.down.sql.
-- Safe to re-run.

begin;

-- Whether the columns are new, decided before they are added: the backfill
-- at the end runs only then.
create temporary table _0036_run on commit drop as
  select not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'registrations' and column_name = 'entry_channel'
  ) as first_run;

-- ── Columns ──────────────────────────────────────────────────────────────────

alter table public.registrations
  add column if not exists entry_channel text not null default 'WEBSITE';
alter table public.registration_groups
  add column if not exists entry_channel text not null default 'WEBSITE';

alter table public.registrations
  drop constraint if exists registrations_entry_channel_check;
alter table public.registrations
  add constraint registrations_entry_channel_check
  check (entry_channel in ('WEBSITE', 'OFFLINE'));

alter table public.registration_groups
  drop constraint if exists registration_groups_entry_channel_check;
alter table public.registration_groups
  add constraint registration_groups_entry_channel_check
  check (entry_channel in ('WEBSITE', 'OFFLINE'));

comment on column public.registrations.entry_channel is
  'WEBSITE: entered and paid on the site (Razorpay, or a code that made it free). OFFLINE: paid outside the site and added or marked paid by an organiser. Set to OFFLINE automatically when a fee-bearing entry becomes PAID without a pay_... id (0036).';
comment on column public.registration_groups.entry_channel is
  'As registrations.entry_channel, for the group as a whole (0036).';

-- ── Automatic tag ───────────────────────────────────────────────────────────
-- tg_argv[0] names the fee column: price on registrations, total on groups.
-- Read through jsonb because a record field that the other table lacks would
-- fail when the expression is prepared.

create or replace function public._tag_offline_payment()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.payment_status = 'PAID'
     and (tg_op = 'INSERT' or old.payment_status is distinct from 'PAID')
     -- An update that changes the tag itself is an organiser's correction.
     and (tg_op = 'INSERT' or new.entry_channel is not distinct from old.entry_channel)
     and coalesce(new.payment_ref, '') not like 'pay\_%'
     and coalesce((to_jsonb(new) ->> tg_argv[0])::numeric, 0) > 0
  then
    new.entry_channel := 'OFFLINE';
  end if;
  return new;
end $$;

revoke all on function public._tag_offline_payment() from public, anon, authenticated;

drop trigger if exists registrations_tag_offline_payment on public.registrations;
create trigger registrations_tag_offline_payment
  before insert or update of payment_status on public.registrations
  for each row execute function public._tag_offline_payment('price');

drop trigger if exists registration_groups_tag_offline_payment on public.registration_groups;
create trigger registration_groups_tag_offline_payment
  before insert or update of payment_status on public.registration_groups
  for each row execute function public._tag_offline_payment('total');

-- ── Admin -> Groups ─────────────────────────────────────────────────────────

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
  created_at timestamptz,
  entry_channel text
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
    g.created_at,
    g.entry_channel
  from public.registration_groups g
  where (p_event_id is null or g.event_id = p_event_id)
    and public.is_admin()        -- SECURITY DEFINER: the check cannot be skipped
  order by g.created_at desc;
$$;

revoke all on function public.get_registration_groups(text) from public, anon;
grant execute on function public.get_registration_groups(text) to authenticated;

-- ── Existing entries (first run only) ──────────────────────────────────────
-- Plain updates of entry_channel only: the triggers above fire on
-- payment_status, so nothing else (bibs, emails) is touched.

update public.registration_groups
   set entry_channel = 'OFFLINE'
 where (select first_run from _0036_run)
   and payment_status = 'PAID'
   and coalesce(total, 0) > 0
   and coalesce(payment_ref, '') not like 'pay\_%';

update public.registrations
   set entry_channel = 'OFFLINE'
 where (select first_run from _0036_run)
   and payment_status = 'PAID'
   and coalesce(price, 0) > 0
   and coalesce(payment_ref, '') not like 'pay\_%';

commit;
