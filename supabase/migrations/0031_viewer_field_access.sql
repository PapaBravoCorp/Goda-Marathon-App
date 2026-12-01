-- 0031_viewer_field_access.sql
--
-- Run after 0030. What each view-only login (stats viewer) sees in the
-- Runners tab is now set per person, from Admin -> Team, instead of being
-- fixed in code.
--
-- Six switches per viewer, all off by default, so nobody sees more than
-- before until an admin switches something on:
--
--   show_phone              full number          (off: last 4 digits, as 0023)
--   show_email              full address         (off: first 2 characters + domain, as 0023)
--   show_emergency_contact  name and number      (off: not returned)
--   show_medical            blood group, medical condition yes/no, allergies
--   show_age_gender         age on race day and gender -- never the date of birth
--   show_address_club       state, pincode, running club
--
-- Name, category, entry type, payment status, amount paid, coupon code,
-- Razorpay ID, registered at, bib, T-shirt size and city stay visible to every
-- viewer, exactly as in 0023.
--
-- The switches are enforced here, in the database: list_runners() returns a
-- field only to a caller allowed to see it, so a switched-off value never
-- reaches the browser. Admins see every field.
--
-- Also: paid_entry. A runner whose first checkout lapsed and who paid on a
-- second attempt appears twice, CANCELLED and PAID; read alone, the CANCELLED
-- row looks like someone still to chase. On a row that is not PAID,
-- paid_entry names the same runner's paid entry ("10K · bib 10005"). Same
-- runner means the same name (runner_name_key(), 0030) and the same email or
-- the same phone (last 10 digits). The name is required because one email or
-- phone can cover a whole family (0030): a child's cancelled attempt must not
-- be marked paid because a sibling paid.
--
-- New here:
--   * stats_viewers: the six switches, updated_at, updated_by.
--   * list_runners(event): the runner list with the switches applied. A new
--     function rather than a change to list_registrations_basic(), whose
--     return type cannot change under CREATE OR REPLACE; that one stays as it
--     is (always masked) for a page loaded before this change.
--   * get_runner_access(): the caller's own switches, so the Runners tab knows
--     which columns to show.
--   * list_stats_viewers() and set_stats_viewer_access(...): admins only, for
--     Admin -> Team. stats_viewers itself stays closed to the API (RLS on, no
--     policies, grants revoked in 0022), so a viewer cannot switch anything on
--     for themselves.
--
-- Nothing existing is modified: not is_admin(), not admin_users, not any
-- policy, not the registration or payment functions, not
-- list_registrations_basic().
--
-- Adding a viewer is still done by hand (README, "Stats viewers"): creating a
-- login needs the service key, which the browser never has.
--
-- Rollback: supabase/rollbacks/0031_viewer_field_access.down.sql (run it
-- before 0023's and 0022's). Tests: supabase/tests/0031_viewer_field_access.test.sql.
-- Safe to re-run; one transaction.

begin;

-- ── 1. The switches ─────────────────────────────────────────────────────────

alter table public.stats_viewers
  add column if not exists show_phone             boolean not null default false,
  add column if not exists show_email             boolean not null default false,
  add column if not exists show_emergency_contact boolean not null default false,
  add column if not exists show_medical           boolean not null default false,
  add column if not exists show_age_gender        boolean not null default false,
  add column if not exists show_address_club      boolean not null default false,
  add column if not exists updated_at             timestamptz,
  add column if not exists updated_by             uuid references auth.users (id) on delete set null;

comment on table public.stats_viewers is
  'View-only team logins: the Stats and Runners tabs and nothing else. Not admins: membership grants no table access. The show_* switches decide which personal details list_runners() returns to each viewer (0031); set them in Admin -> Team. Rows are added by hand in the SQL editor (README, "Stats viewers").';
comment on column public.stats_viewers.show_phone is
  'Runners tab shows the full phone number. Off: last 4 digits.';
comment on column public.stats_viewers.show_email is
  'Runners tab shows the full email. Off: first 2 characters + domain.';
comment on column public.stats_viewers.show_emergency_contact is
  'Runners tab shows the emergency contact name and number. Off: not returned.';
comment on column public.stats_viewers.show_medical is
  'Runners tab shows blood group, medical condition (yes/no) and allergies. Off: not returned. The privacy policy limits these to the race-day medical team.';
comment on column public.stats_viewers.show_age_gender is
  'Runners tab shows age on race day and gender. Never the date of birth. Off: not returned.';
comment on column public.stats_viewers.show_address_club is
  'Runners tab shows state, pincode and running club. Off: not returned.';
comment on column public.stats_viewers.updated_at is
  'When an admin last changed this viewer''s access in Admin -> Team.';
comment on column public.stats_viewers.updated_by is
  'The admin who made that change.';

-- ── 2. The caller's own switches ────────────────────────────────────────────
-- Admins: everything on. Active viewers: their row. Anyone else: refused, the
-- same as the stats and the runner list.

create or replace function public.get_runner_access()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_access jsonb;
begin
  if public.is_admin() then
    return jsonb_build_object(
      'role', 'admin',
      'phone', true, 'email', true, 'emergency_contact', true,
      'medical', true, 'age_gender', true, 'address_club', true);
  end if;

  select jsonb_build_object(
           'role', 'viewer',
           'phone',             v.show_phone,
           'email',             v.show_email,
           'emergency_contact', v.show_emergency_contact,
           'medical',           v.show_medical,
           'age_gender',        v.show_age_gender,
           'address_club',      v.show_address_club)
    into v_access
    from public.stats_viewers v
   where v.user_id = auth.uid()
     and v.active;

  if v_access is null then
    raise exception 'You do not have access to the runner list.'
      using errcode = '42501';  -- insufficient_privilege: PostgREST answers 403
  end if;

  return v_access;
end;
$$;

comment on function public.get_runner_access() is
  'The caller''s own Runners-tab access: role (admin | viewer) and one true/false per detail group (phone, email, emergency_contact, medical, age_gender, address_club). Admins get all true. Refuses anyone who is not an admin or an active stats viewer.';

revoke all on function public.get_runner_access() from public, anon;
grant execute on function public.get_runner_access() to authenticated;

-- ── 3. The runner list ──────────────────────────────────────────────────────
-- Same rows, order and always-visible columns as list_registrations_basic()
-- (0023), including how amount_paid is worked out. Each extra column is
-- returned only when the caller's switch for it is on; otherwise phone and
-- email come back masked exactly as in 0023 and the rest come back NULL.
--
-- The live database already has a list_runners(text): migration
-- 0027_runner_list_with_phone from branch claude/funny-lovelace-9f4mrv, applied
-- on 7 Nov but never merged. It gives every viewer the full phone and matches
-- paid_entry without the name. Its return type differs, so CREATE OR REPLACE
-- cannot replace it: it is dropped first. Both happen in this one
-- transaction, so there is no moment without the function.

drop function if exists public.list_runners(text);

create function public.list_runners(p_event_id text)
returns table (
  name                     text,
  category                 text,
  entry_type               text,
  group_name               text,
  payment_status           text,
  amount_paid              numeric,
  coupon_code              text,
  razorpay_payment_id      text,
  registered_at            timestamptz,
  bib                      text,
  tshirt_size              text,
  city                     text,
  phone                    text,
  email                    text,
  emergency_contact_name   text,
  emergency_contact_number text,
  blood_group              text,
  has_medical_condition    boolean,
  allergies                text,
  age                      integer,
  gender                   text,
  state                    text,
  pincode                  text,
  club_name                text,
  paid_entry               text
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_phone    boolean;
  v_email    boolean;
  v_emerg    boolean;
  v_medical  boolean;
  v_age      boolean;
  v_address  boolean;
  v_race_day date;
begin
  if public.is_admin() then
    v_phone := true; v_email := true; v_emerg := true;
    v_medical := true; v_age := true; v_address := true;
  else
    select v.show_phone, v.show_email, v.show_emergency_contact,
           v.show_medical, v.show_age_gender, v.show_address_club
      into v_phone, v_email, v_emerg, v_medical, v_age, v_address
      from public.stats_viewers v
     where v.user_id = auth.uid()
       and v.active;

    if not found then
      raise exception 'You do not have access to the runner list.'
        using errcode = '42501';  -- insufficient_privilege: PostgREST answers 403
    end if;
  end if;

  -- Age is counted on race day, so it matches the start list on the day.
  select ev.date into v_race_day from public.events ev where ev.id = p_event_id;

  -- Every column is qualified: the output names above are variables inside
  -- this function and would otherwise shadow the table's columns.
  return query
  with entries as (
    select r.*,
           public.runner_name_key(r.first_name, r.last_name) as name_key,
           public._phone10(r.phone)                         as phone10,
           nullif(lower(btrim(r.email)), '')                as email_key
      from public.registrations r
     where r.event_id = p_event_id
  ),
  paid as (
    select e.id, e.name_key, e.phone10, e.email_key, e.created_at,
           concat_ws(' · ', e.category, 'bib ' || e.bib) as label
      from entries e
     where e.payment_status = 'PAID'
  )
  select
    nullif(btrim(concat_ws(' ', btrim(e.first_name), btrim(e.last_name))), '')::text,
    e.category::text,
    case when e.group_id is null then 'Individual' else 'Group' end::text,
    case when e.group_id is null then null
         else coalesce(nullif(btrim(g.organisation_name), ''), g.group_code) end::text,
    e.payment_status::text,
    case when e.payment_status = 'PAID'
         then coalesce(round(pay.kept_paise / 100.0, 2), e.price) end::numeric,
    e.coupon_code::text,
    e.payment_ref::text,
    e.created_at,
    e.bib::text,
    e.tshirt_size::text,
    e.city::text,
    case when v_phone then nullif(btrim(e.phone), '') else public.mask_phone(e.phone) end::text,
    case when v_email then nullif(btrim(e.email), '') else public.mask_email(e.email) end::text,
    case when v_emerg then nullif(btrim(e.emergency_contact_name), '') end::text,
    case when v_emerg then nullif(btrim(e.emergency_contact_number), '') end::text,
    case when v_medical then nullif(btrim(e.blood_group), '') end::text,
    case when v_medical then e.has_medical_condition end::boolean,
    case when v_medical then nullif(btrim(e.allergies), '') end::text,
    case when v_age and e.dob is not null
         then date_part('year', pg_catalog.age(coalesce(v_race_day, current_date), e.dob))::integer end,
    case when v_age then nullif(btrim(e.gender), '') end::text,
    case when v_address then nullif(btrim(e.state), '') end::text,
    case when v_address then nullif(btrim(e.pincode), '') end::text,
    case when v_address then nullif(btrim(e.club_name), '') end::text,
    pe.label::text
  from entries e
  left join public.registration_groups g on g.id = e.group_id
  -- The Razorpay payment that settled this entry on its own. A group's
  -- payment row has no registration_id, so members never match it.
  left join lateral (
    select p.amount_paise - p.refunded_paise as kept_paise
      from public.payments p
     where p.registration_id = e.id
       and p.razorpay_payment_id = e.payment_ref
       and p.status = 'PAID'
  ) pay on true
  -- For an entry that is not paid: the same runner's paid entry, if any.
  -- Same runner = same name, and the same email or the same phone.
  left join lateral (
    select o.label
      from paid o
     where e.payment_status is distinct from 'PAID'
       and o.id <> e.id
       and e.name_key <> ''
       and o.name_key = e.name_key
       and ((e.email_key is not null and o.email_key = e.email_key)
            or (e.phone10 is not null and o.phone10 = e.phone10))
     order by o.created_at
     limit 1
  ) pe on true
  order by e.created_at desc;
end;
$$;

comment on function public.list_runners(text) is
  'Runner list for one event, for admins and active stats viewers. Each viewer gets phone, email, emergency contact, medical details, age/gender and address/club only where their stats_viewers switch is on (phone and email are otherwise masked as in 0023; the rest are NULL). Admins get everything. paid_entry names the same runner''s PAID entry (same name + same email or phone) on rows that are not paid. Never returns the date of birth.';

revoke all on function public.list_runners(text) from public, anon;
grant execute on function public.list_runners(text) to authenticated;

-- ── 4. Admin -> Team ────────────────────────────────────────────────────────

create or replace function public.list_stats_viewers()
returns table (
  user_id                uuid,
  name                   text,
  login_email            text,
  active                 boolean,
  show_phone             boolean,
  show_email             boolean,
  show_emergency_contact boolean,
  show_medical           boolean,
  show_age_gender        boolean,
  show_address_club      boolean,
  created_at             timestamptz,
  updated_at             timestamptz,
  updated_by_email       text,
  last_sign_in_at        timestamptz
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can see team access.'
      using errcode = '42501';
  end if;

  return query
  select v.user_id, v.name, u.email::text, v.active,
         v.show_phone, v.show_email, v.show_emergency_contact,
         v.show_medical, v.show_age_gender, v.show_address_club,
         v.created_at, v.updated_at, ub.email::text, u.last_sign_in_at
    from public.stats_viewers v
    left join auth.users u  on u.id  = v.user_id
    left join auth.users ub on ub.id = v.updated_by
   order by v.active desc, lower(coalesce(v.name, u.email::text)), v.created_at;
end;
$$;

comment on function public.list_stats_viewers() is
  'Admins only. Every stats viewer with their login email, active flag, Runners-tab switches, last sign-in and who last changed their access. For Admin -> Team.';

revoke all on function public.list_stats_viewers() from public, anon;
grant execute on function public.list_stats_viewers() to authenticated;

-- Changes only what is passed: a NULL argument leaves that setting as it is,
-- so the screen can save one switch at a time. Returns the viewer's row as it
-- now stands. Adding or deleting viewers is not possible through here.
create or replace function public.set_stats_viewer_access(
  p_user_id                uuid,
  p_active                 boolean default null,
  p_show_phone             boolean default null,
  p_show_email             boolean default null,
  p_show_emergency_contact boolean default null,
  p_show_medical           boolean default null,
  p_show_age_gender        boolean default null,
  p_show_address_club      boolean default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.stats_viewers%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change team access.'
      using errcode = '42501';
  end if;

  update public.stats_viewers v
     set active                 = coalesce(p_active,                 v.active),
         show_phone             = coalesce(p_show_phone,             v.show_phone),
         show_email             = coalesce(p_show_email,             v.show_email),
         show_emergency_contact = coalesce(p_show_emergency_contact, v.show_emergency_contact),
         show_medical           = coalesce(p_show_medical,           v.show_medical),
         show_age_gender        = coalesce(p_show_age_gender,        v.show_age_gender),
         show_address_club      = coalesce(p_show_address_club,      v.show_address_club),
         updated_at             = now(),
         updated_by             = auth.uid()
   where v.user_id = p_user_id
  returning v.* into v_row;

  if not found then
    raise exception 'That login is not a stats viewer.'
      using errcode = 'P0002';  -- no_data_found
  end if;

  return jsonb_build_object(
    'user_id',                v_row.user_id,
    'name',                   v_row.name,
    'active',                 v_row.active,
    'show_phone',             v_row.show_phone,
    'show_email',             v_row.show_email,
    'show_emergency_contact', v_row.show_emergency_contact,
    'show_medical',           v_row.show_medical,
    'show_age_gender',        v_row.show_age_gender,
    'show_address_club',      v_row.show_address_club,
    'updated_at',             v_row.updated_at,
    'updated_by_email',       (select u.email::text from auth.users u where u.id = v_row.updated_by));
end;
$$;

comment on function public.set_stats_viewer_access(uuid, boolean, boolean, boolean, boolean, boolean, boolean, boolean) is
  'Admins only. Switches a stats viewer on or off and sets their Runners-tab switches; NULL leaves a setting unchanged. Records who changed it and when. Cannot add or remove viewers.';

revoke all on function public.set_stats_viewer_access(uuid, boolean, boolean, boolean, boolean, boolean, boolean, boolean) from public, anon;
grant execute on function public.set_stats_viewer_access(uuid, boolean, boolean, boolean, boolean, boolean, boolean, boolean) to authenticated;

commit;
