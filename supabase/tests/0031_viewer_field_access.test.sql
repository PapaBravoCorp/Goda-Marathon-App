-- Tests for 0031_viewer_field_access.sql: the per-viewer switches, list_runners(),
-- get_runner_access(), the admin-only Team functions and the paid_entry marker.
-- Run by run-db-tests.sh after every migration has been applied. Same pattern
-- as 0022/0023's tests: each block acts as one caller, then rolls back.

\set ON_ERROR_STOP 1

\ir helpers.sql

-- A second active viewer, to prove one viewer's switches never reach another.
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000e', 'second@test.local');
insert into public.stats_viewers (user_id, name, active) values
  ('00000000-0000-0000-0000-00000000000e', 'Second viewer', true);
update auth.users set last_sign_in_at = '2026-12-01 09:48+00'
 where id = '00000000-0000-0000-0000-00000000000b';

-- ── Fixtures ────────────────────────────────────────────────────────────────
-- Race day is 30 days from whenever this runs, and Asha turns 36 ten days
-- from now: 35 today, 36 on race day. The age shown must be the race-day one.
set session_replication_role = replica;

insert into public.events (id, name, date) values
  ('access-2026',  'Access Test Run', current_date + 30),
  ('access-other', 'Another Run',     current_date + 30);

-- Asha has every detail filled with a recognisable value. The rest exist for
-- the paid_entry marker:
--   Rahul    CANCELLED, then PAID under the same name, same phone (typed
--            differently) and same email (different case)   -> marked
--   (no name) CANCELLED, Rahul's phone and email                 -> not marked
--   Rohan    CANCELLED; his sister Kavya PAID on the family's shared email
--            and phone                                          -> not marked
--   priya    CANCELLED as "  priya  NAIR", PAID as "Priya Nair" with a new
--            email and the same phone                           -> marked
--   Amit     CANCELLED and a different Amit Jain PAID: same name, no shared
--            email or phone                                     -> not marked
--   Sneha    CANCELLED here, PAID only in another event          -> not marked
--   Neel     PENDING, PAID under the same name and phone, other email -> marked
insert into public.registrations
  (first_name, last_name, email, phone, dob, gender, blood_group,
   emergency_contact_name, emergency_contact_number, has_medical_condition, allergies,
   state, pincode, club_name, category, tshirt_size, city, coupon_code, payment_status,
   list_price, discount_amount, price, payment_ref, bib, event_id, created_at)
values
  ('Asha', 'Kulkarni', 'asha.k@example.com', '+91 98765 43210', ((current_date + 10) - interval '36 years')::date,
   'female', 'AB-', 'Ramesh Kulkarni', '9111111111', true, 'peanuts',
   'Maharashtra', '422001', 'Nashik Runners', '10K', 'M', 'Nashik', null, 'PAID',
   799, 0, 799, 'pay_ASHA1', '10001', 'access-2026', '2026-11-01 05:00+00'),
  ('Rahul', 'More', 'rahul@more.in', '9822000001', '1991-01-01',
   'male', 'O+', 'Someone', '9222222222', false, null,
   'Maharashtra', '422002', null, '10K', 'L', 'Nashik', null, 'CANCELLED',
   799, 0, 799, null, null, 'access-2026', '2026-11-02 05:00+00'),
  ('Rahul', 'More', ' RAHUL@more.in', '+91 98220 00001', '1991-01-01',
   'male', 'O+', 'Someone', '9222222222', false, null,
   'Maharashtra', '422002', null, '10K', 'L', 'Nashik', null, 'PAID',
   799, 0, 799, null, '10005', 'access-2026', '2026-11-02 05:30+00'),
  ('', null, 'rahul@more.in', '9822000001', '1991-01-01',
   null, null, null, null, false, null,
   null, null, null, '10K', null, null, null, 'CANCELLED',
   799, 0, 799, null, null, 'access-2026', '2026-11-02 06:00+00'),
  ('Kavya', 'Shah', 'family@shah.in', '9822000002', '2014-03-03',
   'female', 'B+', 'Parent Shah', '9333333333', false, null,
   'Maharashtra', '422003', null, '5K', 'S', 'Nashik', null, 'PAID',
   499, 0, 499, null, '5001', 'access-2026', '2026-11-03 05:00+00'),
  ('Rohan', 'Shah', 'family@shah.in', '9822000002', '2016-04-04',
   'male', 'B+', 'Parent Shah', '9333333333', false, null,
   'Maharashtra', '422003', null, '5K', 'XS', 'Nashik', null, 'CANCELLED',
   499, 0, 499, null, null, 'access-2026', '2026-11-03 05:10+00'),
  ('  priya ', ' NAIR', 'priya.old@mail.in', '9822000003', '1994-05-05',
   'female', 'A+', 'Someone', '9444444444', false, null,
   'Maharashtra', '422004', null, '21K', 'S', 'Pune', null, 'CANCELLED',
   1499, 0, 1499, null, null, 'access-2026', '2026-11-04 05:00+00'),
  ('Priya', 'Nair', 'priya.new@mail.in', '98220 00003', '1994-05-05',
   'female', 'A+', 'Someone', '9444444444', false, null,
   'Maharashtra', '422004', null, '21K', 'S', 'Pune', null, 'PAID',
   1499, 0, 1499, null, '21001', 'access-2026', '2026-11-04 05:20+00'),
  ('Amit', 'Jain', 'amit1@x.in', '9000000011', '1980-06-06',
   'male', 'O-', 'Someone', '9555555555', false, null,
   'Maharashtra', '422005', null, '10K', 'M', 'Pune', null, 'CANCELLED',
   799, 0, 799, null, null, 'access-2026', '2026-11-05 05:00+00'),
  ('Amit', 'Jain', 'amit2@x.in', '9000000012', '1982-07-07',
   'male', 'O-', 'Someone', '9555555555', false, null,
   'Maharashtra', '422005', null, '10K', 'M', 'Pune', null, 'PAID',
   799, 0, 799, null, '10006', 'access-2026', '2026-11-05 06:00+00'),
  ('Sneha', 'Rao', 'sneha@rao.in', '9822000004', '1997-08-08',
   'female', 'B-', 'Someone', '9666666666', false, null,
   'Maharashtra', '422006', null, '10K', 'S', 'Nashik', null, 'CANCELLED',
   799, 0, 799, null, null, 'access-2026', '2026-11-06 05:00+00'),
  ('Sneha', 'Rao', 'sneha@rao.in', '9822000004', '1997-08-08',
   'female', 'B-', 'Someone', '9666666666', false, null,
   'Maharashtra', '422006', null, '10K', 'S', 'Nashik', null, 'PAID',
   799, 0, 799, null, '10001', 'access-other', '2026-11-06 05:30+00'),
  ('Neel', 'Patil', 'neel@a.in', '9822000005', '1999-09-09',
   'male', 'A-', 'Someone', '9777777777', false, null,
   'Maharashtra', '422007', null, '10K', 'L', 'Nashik', null, 'PENDING',
   799, 0, 799, null, null, 'access-2026', '2026-11-07 05:00+00'),
  ('Neel', 'Patil', 'neel@b.in', '9822000005', '1999-09-09',
   'male', 'A-', 'Someone', '9777777777', false, null,
   'Maharashtra', '422007', null, '10K', 'L', 'Nashik', null, 'PAID',
   799, 0, 799, null, '10007', 'access-2026', '2026-11-07 05:30+00');

insert into public.payments
  (event_id, registration_id, group_id, razorpay_order_id, razorpay_payment_id,
   amount_paise, refunded_paise, status, paid_at)
select 'access-2026', r.id, null, 'order_ASHA1', 'pay_ASHA1', 79900, 0, 'PAID', r.created_at
  from public.registrations r
 where r.payment_ref = 'pay_ASHA1';

set session_replication_role = origin;

-- Asha's details: what each switch reveals, and what is returned with it off.
create table test.asha (full_values jsonb, off_values jsonb);
insert into test.asha values (
  '{"phone": "+91 98765 43210", "email": "asha.k@example.com",
    "emergency_contact_name": "Ramesh Kulkarni", "emergency_contact_number": "9111111111",
    "blood_group": "AB-", "has_medical_condition": true, "allergies": "peanuts",
    "age": 36, "gender": "female",
    "state": "Maharashtra", "pincode": "422001", "club_name": "Nashik Runners"}',
  '{"phone": "******3210", "email": "as***@example.com",
    "emergency_contact_name": null, "emergency_contact_number": null,
    "blood_group": null, "has_medical_condition": null, "allergies": null,
    "age": null, "gender": null,
    "state": null, "pincode": null, "club_name": null}');
grant select on test.asha to authenticated;

-- Which fields each switch controls, and its name in get_runner_access().
create table test.switches (sw text primary key, access_key text, fields text[]);
insert into test.switches values
  ('show_phone',             'phone',             array['phone']),
  ('show_email',             'email',             array['email']),
  ('show_emergency_contact', 'emergency_contact', array['emergency_contact_name', 'emergency_contact_number']),
  ('show_medical',           'medical',           array['blood_group', 'has_medical_condition', 'allergies']),
  ('show_age_gender',        'age_gender',        array['age', 'gender']),
  ('show_address_club',      'address_club',      array['state', 'pincode', 'club_name']);
grant select on test.switches to authenticated;

-- ── Grants and defaults (as the owner) ──────────────────────────────────────
do $$
begin
  perform test.ok(
    not has_function_privilege('anon', 'public.list_runners(text)', 'execute')
    and not has_function_privilege('anon', 'public.get_runner_access()', 'execute')
    and not has_function_privilege('anon', 'public.list_stats_viewers()', 'execute')
    and not has_function_privilege('anon',
          'public.set_stats_viewer_access(uuid, boolean, boolean, boolean, boolean, boolean, boolean, boolean)', 'execute'),
    'grants: anon can execute none of the four new functions');
  perform test.ok(
    has_function_privilege('authenticated', 'public.list_runners(text)', 'execute')
    and has_function_privilege('authenticated', 'public.get_runner_access()', 'execute'),
    'grants: signed-in users can call list_runners and get_runner_access (each checks access itself)');
  perform test.ok(
    not has_table_privilege('authenticated', 'public.stats_viewers', 'select')
    and not has_table_privilege('authenticated', 'public.stats_viewers', 'update'),
    'grants: stats_viewers is still closed to the API');
  perform test.ok(
    (select bool_and(not (v.show_phone or v.show_email or v.show_emergency_contact
                          or v.show_medical or v.show_age_gender or v.show_address_club))
       from public.stats_viewers v),
    'defaults: every existing viewer starts with all six switches off');
end $$;

-- ── Not signed in, signed in with no role, deactivated ──────────────────────
begin;
set local role anon;
do $$
begin
  perform test.act_as(null);
  begin
    perform * from public.list_runners('access-2026');
    raise exception 'FAIL - anon got the runner list';
  exception when insufficient_privilege then
    perform test.ok(true, 'anon: list_runners errors');
  end;
  begin
    perform public.get_runner_access();
    raise exception 'FAIL - anon got runner access';
  exception when insufficient_privilege then
    perform test.ok(true, 'anon: get_runner_access errors');
  end;
  begin
    perform * from public.list_stats_viewers();
    raise exception 'FAIL - anon listed the viewers';
  exception when insufficient_privilege then
    perform test.ok(true, 'anon: list_stats_viewers errors');
  end;
  begin
    perform public.set_stats_viewer_access('00000000-0000-0000-0000-00000000000b', p_show_phone => true);
    raise exception 'FAIL - anon changed a viewer';
  exception when insufficient_privilege then
    perform test.ok(true, 'anon: set_stats_viewer_access errors');
  end;
end $$;
rollback;

begin;
set local role authenticated;
do $$
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000d');
  begin
    perform * from public.list_runners('access-2026');
    raise exception 'FAIL - a signed-in non-staff user got the runner list';
  exception when insufficient_privilege then
    perform test.ok(true, 'signed-in non-staff: list_runners errors');
  end;
  begin
    perform public.get_runner_access();
    raise exception 'FAIL - a signed-in non-staff user got runner access';
  exception when insufficient_privilege then
    perform test.ok(true, 'signed-in non-staff: get_runner_access errors');
  end;
  begin
    perform * from public.list_stats_viewers();
    raise exception 'FAIL - a signed-in non-staff user listed the viewers';
  exception when insufficient_privilege then
    perform test.ok(true, 'signed-in non-staff: list_stats_viewers errors');
  end;
end $$;
rollback;

-- Every switch on, but the viewer is deactivated: still nothing.
begin;
update public.stats_viewers
   set show_phone = true, show_email = true, show_emergency_contact = true,
       show_medical = true, show_age_gender = true, show_address_club = true
 where user_id = '00000000-0000-0000-0000-00000000000c';
set local role authenticated;
do $$
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000c');
  begin
    perform * from public.list_runners('access-2026');
    raise exception 'FAIL - an inactive viewer got the runner list';
  exception when insufficient_privilege then
    perform test.ok(true, 'inactive viewer with every switch on: list_runners errors');
  end;
  begin
    perform public.get_runner_access();
    raise exception 'FAIL - an inactive viewer got runner access';
  exception when insufficient_privilege then
    perform test.ok(true, 'inactive viewer: get_runner_access errors');
  end;
end $$;
rollback;

-- ── Active viewer, everything off: exactly what 0023 showed ─────────────────
begin;
set local role authenticated;
do $$
declare
  got  jsonb;
  old  jsonb;
  n    bigint;
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000b');

  perform test.ok(public.get_runner_access() = '{"role": "viewer", "phone": false, "email": false,
      "emergency_contact": false, "medical": false, "age_gender": false, "address_club": false}'::jsonb,
    'viewer, all off: get_runner_access says viewer, every switch false');

  perform test.ok(
    (select array_agg(k order by k) from jsonb_object_keys(
       (select to_jsonb(x) from public.list_runners('access-2026') x limit 1)) k)
    = array['age', 'allergies', 'amount_paid', 'bib', 'blood_group', 'category', 'city', 'club_name',
            'coupon_code', 'email', 'emergency_contact_name', 'emergency_contact_number', 'entry_type',
            'gender', 'group_name', 'has_medical_condition', 'name', 'paid_entry', 'payment_status',
            'phone', 'pincode', 'razorpay_payment_id', 'registered_at', 'state', 'tshirt_size'],
    'list_runners: the agreed columns, and no date of birth');

  perform test.ok((select count(*) from public.list_runners('access-2026')) = 13,
    'list_runners: every entry of this event, every status, none from another event');

  select (select jsonb_object_agg(k, to_jsonb(x) -> k) from jsonb_object_keys(a.off_values) k)
    into got
    from public.list_runners('access-2026') x, test.asha a
   where x.name = 'Asha Kulkarni';
  perform test.ok(got = (select off_values from test.asha),
    'viewer, all off: phone and email masked as in 0023, every other detail empty');

  -- Same rows, same order, same values as list_registrations_basic().
  select jsonb_agg(jsonb_build_object(
           'name', x.name, 'category', x.category, 'entry_type', x.entry_type, 'group_name', x.group_name,
           'payment_status', x.payment_status, 'amount_paid', x.amount_paid, 'coupon_code', x.coupon_code,
           'razorpay_payment_id', x.razorpay_payment_id, 'registered_at', x.registered_at, 'bib', x.bib,
           'tshirt_size', x.tshirt_size, 'city', x.city, 'phone', x.phone, 'email', x.email)
           order by x.registered_at desc)
    into got from public.list_runners('access-2026') x;
  select jsonb_agg(jsonb_build_object(
           'name', x.name, 'category', x.category, 'entry_type', x.entry_type, 'group_name', x.group_name,
           'payment_status', x.payment_status, 'amount_paid', x.amount_paid, 'coupon_code', x.coupon_code,
           'razorpay_payment_id', x.razorpay_payment_id, 'registered_at', x.registered_at, 'bib', x.bib,
           'tshirt_size', x.tshirt_size, 'city', x.city, 'phone', x.phone_masked, 'email', x.email_masked)
           order by x.registered_at desc)
    into old from public.list_registrations_basic('access-2026') x;
  perform test.ok(got = old and jsonb_array_length(got) = 13,
    'viewer, all off: identical to list_registrations_basic (0023) for every row, amount paid included');

  create temp table all_off_out on commit drop as
    select * from public.list_runners('access-2026');

  begin
    select count(*) into n from public.stats_viewers;
    raise exception 'FAIL - a viewer could read stats_viewers';
  exception when insufficient_privilege then
    perform test.ok(true, 'viewer: cannot read stats_viewers');
  end;
  begin
    update public.stats_viewers set show_phone = true where user_id = auth.uid();
    raise exception 'FAIL - a viewer could switch on their own phone access';
  exception when insufficient_privilege then
    perform test.ok(true, 'viewer: cannot change stats_viewers directly');
  end;
end $$;

-- Owner side: nothing a switched-off viewer must not see is anywhere in the response.
reset role;
do $$
declare
  leaked text;
begin
  select string_agg(v, ', ') into leaked
    from (
      select distinct unnest(array[
               r.email, btrim(r.email), r.phone, regexp_replace(r.phone, '\D', '', 'g'), r.dob::text,
               r.blood_group, r.emergency_contact_name, r.emergency_contact_number, r.allergies,
               r.state, r.pincode, r.club_name]) as v
        from public.registrations r
       where r.event_id = 'access-2026'
    ) sensitive
   where length(v) >= 3
     and (select string_agg(to_jsonb(o)::text, ' ') from all_off_out o) like '%' || v || '%';
  perform test.ok(leaked is null,
    'viewer, all off: no full phone, email, date of birth, emergency contact, medical detail, state, pincode or club anywhere in the response'
    || coalesce(' (found: ' || leaked || ')', ''));
  perform test.ok(
    (select bool_and(o.age is null and o.gender is null and o.has_medical_condition is null) from all_off_out o),
    'viewer, all off: no age, gender or medical yes/no on any row');
end $$;
rollback;

-- ── Each switch on its own shows its own details and nothing else ───────────
-- Run as the owner acting as the viewer: list_runners() decides from
-- auth.uid() and stats_viewers, so the role does not change the result (the
-- blocks above and below run as authenticated).
begin;
do $$
declare
  s        record;
  got      jsonb;
  expected jsonb;
  f        text;
  others   text[];
  bad      bigint;
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000b');
  for s in select * from test.switches order by sw loop
    update public.stats_viewers
       set show_phone = false, show_email = false, show_emergency_contact = false,
           show_medical = false, show_age_gender = false, show_address_club = false
     where user_id = '00000000-0000-0000-0000-00000000000b';
    execute format('update public.stats_viewers set %I = true where user_id = $1', s.sw)
      using '00000000-0000-0000-0000-00000000000b'::uuid;

    expected := (select off_values from test.asha);
    foreach f in array s.fields loop
      expected := jsonb_set(expected, array[f], (select full_values -> f from test.asha));
    end loop;
    select (select jsonb_object_agg(k, to_jsonb(x) -> k) from jsonb_object_keys(expected) k)
      into got
      from public.list_runners('access-2026') x
     where x.name = 'Asha Kulkarni';
    perform test.ok(got = expected,
      s.sw || ' alone: Asha''s ' || array_to_string(s.fields, ', ') || ' shown in full, everything else masked or empty');

    -- Every other runner too: fields outside this switch stay masked or empty.
    select array_agg(k) into others
      from jsonb_object_keys(expected) k
     where k <> all (s.fields);
    select count(*) into bad
      from public.list_runners('access-2026') x, lateral jsonb_each(to_jsonb(x)) j
     where j.key = any (others)
       and j.value <> 'null'::jsonb
       and not (j.key = 'phone' and j.value #>> '{}' ~ '^\*{6}(\d{4})?$')
       and not (j.key = 'email' and j.value #>> '{}' ~ '^[^@*]{0,2}\*{3}(@[^@]*)?$');
    perform test.ok(bad = 0, s.sw || ' alone: no other detail shows for any runner');

    perform test.ok(
      public.get_runner_access() -> s.access_key = 'true'::jsonb
      and (select count(*) from jsonb_each(public.get_runner_access()) a where a.value = 'true'::jsonb) = 1,
      s.sw || ' alone: get_runner_access reports just that switch');
  end loop;
end $$;
rollback;

-- ── Age is on race day; full values as stored ───────────────────────────────
begin;
update public.stats_viewers
   set show_phone = true, show_email = true, show_emergency_contact = true,
       show_medical = true, show_age_gender = true, show_address_club = true
 where user_id = '00000000-0000-0000-0000-00000000000b';
set local role authenticated;
do $$
declare
  got jsonb;
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000b');
  select (select jsonb_object_agg(k, to_jsonb(x) -> k) from jsonb_object_keys(a.full_values) k)
    into got
    from public.list_runners('access-2026') x, test.asha a
   where x.name = 'Asha Kulkarni';
  perform test.ok(got = (select full_values from test.asha),
    'viewer, all on: every detail exactly as stored');
  perform test.ok((got ->> 'age')::int = 36
                  and date_part('year', age(current_date, ((current_date + 10) - interval '36 years')::date)) = 35,
    'viewer, all on: age is counted on race day (36), not today (35)');
  perform test.ok(
    (select bool_and(x.phone is not null and x.email is not null and x.phone !~ '\*' and x.email !~ '\*')
       from public.list_runners('access-2026') x),
    'viewer, all on: every row''s phone and email in full, none masked');
end $$;
rollback;

-- ── One viewer's switches never reach another viewer ────────────────────────
begin;
update public.stats_viewers set show_phone = true, show_email = true
 where user_id = '00000000-0000-0000-0000-00000000000b';
set local role authenticated;
do $$
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000b');
  perform test.ok(
    (select x.phone = '+91 98765 43210' and x.email = 'asha.k@example.com'
       from public.list_runners('access-2026') x where x.name = 'Asha Kulkarni'),
    'viewer with phone + email on: sees them in full');

  perform test.act_as('00000000-0000-0000-0000-00000000000e');
  perform test.ok(
    (select x.phone = '******3210' and x.email = 'as***@example.com'
       from public.list_runners('access-2026') x where x.name = 'Asha Kulkarni'),
    'second viewer, switches off: still masked while the first viewer''s are on');
  perform test.ok(public.get_runner_access() ->> 'phone' = 'false',
    'second viewer: get_runner_access is their own, not the first viewer''s');
end $$;
rollback;

-- ── Admin: everything, without any switches ─────────────────────────────────
begin;
set local role authenticated;
do $$
declare
  got jsonb;
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000a');
  perform test.ok(public.get_runner_access() = '{"role": "admin", "phone": true, "email": true,
      "emergency_contact": true, "medical": true, "age_gender": true, "address_club": true}'::jsonb,
    'admin: get_runner_access says admin, every switch true');
  select (select jsonb_object_agg(k, to_jsonb(x) -> k) from jsonb_object_keys(a.full_values) k)
    into got
    from public.list_runners('access-2026') x, test.asha a
   where x.name = 'Asha Kulkarni';
  perform test.ok(got = (select full_values from test.asha), 'admin: list_runners returns every detail');
end $$;
rollback;

-- ── The paid_entry marker ───────────────────────────────────────────────────
begin;
set local role authenticated;
do $$
declare
  got jsonb;
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000b');
  select jsonb_object_agg(coalesce(x.name, '(no name)') || ' / ' || x.payment_status, x.paid_entry)
    into got from public.list_runners('access-2026') x;

  perform test.ok(got ->> 'Rahul More / CANCELLED' = '10K · bib 10005',
    'paid marker: a cancelled attempt by someone who then paid (same name, phone typed differently, email in other case) names the paid entry');
  perform test.ok(got ->> 'priya NAIR / CANCELLED' = '21K · bib 21001',
    'paid marker: the name matches however it was spaced or capitalised, and a new email does not stop a phone match');
  perform test.ok(got ->> 'Neel Patil / PENDING' = '10K · bib 10007',
    'paid marker: a pending entry is marked too when the same runner paid in another entry');
  perform test.ok(got -> 'Rohan Shah / CANCELLED' = 'null'::jsonb,
    'paid marker: a family member''s payment on the shared email and phone does not mark another runner as paid');
  perform test.ok(got -> 'Amit Jain / CANCELLED' = 'null'::jsonb,
    'paid marker: the same name alone, with no shared email or phone, is not a match');
  perform test.ok(got -> 'Sneha Rao / CANCELLED' = 'null'::jsonb,
    'paid marker: a payment for another event does not count');
  perform test.ok(got -> '(no name) / CANCELLED' = 'null'::jsonb,
    'paid marker: an entry with no name is never matched');
  perform test.ok(
    (select bool_and(x.paid_entry is null) from public.list_runners('access-2026') x where x.payment_status = 'PAID'),
    'paid marker: never on a PAID row');
end $$;
rollback;

-- ── Admin -> Team: list and change access ───────────────────────────────────
begin;
set local role authenticated;
do $$
declare
  got jsonb;
  r   record;
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000a');

  select jsonb_agg(jsonb_build_object('name', v.name, 'login_email', v.login_email, 'active', v.active))
    into got from public.list_stats_viewers() v;
  perform test.ok(got = '[{"name": "Second viewer", "login_email": "second@test.local", "active": true},
                          {"name": "Viewer", "login_email": "viewer@test.local", "active": true},
                          {"name": "Former viewer", "login_email": "former@test.local", "active": false}]'::jsonb,
    'admin: list_stats_viewers lists every viewer with their login, active ones first');
  perform test.ok(
    (select v.last_sign_in_at = '2026-12-01 09:48+00' and v.updated_at is null
       from public.list_stats_viewers() v where v.name = 'Viewer'),
    'admin: list_stats_viewers shows the last sign-in');

  got := public.set_stats_viewer_access('00000000-0000-0000-0000-00000000000b', p_show_email => true);
  got := public.set_stats_viewer_access('00000000-0000-0000-0000-00000000000b', p_show_phone => true);
  perform test.ok((got ->> 'show_phone')::boolean and (got ->> 'show_email')::boolean
                  and not (got ->> 'show_medical')::boolean and (got ->> 'active')::boolean,
    'admin: one switch at a time; a switch not passed is left as it was');
  perform test.ok(got ->> 'updated_by_email' = 'admin@test.local' and got ->> 'updated_at' is not null,
    'admin: the saved row comes back with when and by whom');

  select * into r from public.list_stats_viewers() v where v.name = 'Viewer';
  perform test.ok(r.show_phone and r.show_email and not r.show_emergency_contact
                  and r.updated_at is not null and r.updated_by_email = 'admin@test.local',
    'admin: the change is saved with who made it and when');

  perform public.set_stats_viewer_access('00000000-0000-0000-0000-00000000000b', p_active => false);
  perform test.act_as('00000000-0000-0000-0000-00000000000b');
  begin
    perform * from public.list_runners('access-2026');
    raise exception 'FAIL - a viewer switched off in Admin -> Team still got the runner list';
  exception when insufficient_privilege then
    perform test.ok(true, 'admin: switching a viewer off stops their access at once');
  end;

  perform test.act_as('00000000-0000-0000-0000-00000000000a');
  perform public.set_stats_viewer_access('00000000-0000-0000-0000-00000000000b', p_active => true);
  perform test.act_as('00000000-0000-0000-0000-00000000000b');
  perform test.ok(
    (select x.phone = '+91 98765 43210' from public.list_runners('access-2026') x where x.name = 'Asha Kulkarni'),
    'admin: switching the viewer back on restores access with their switches intact');

  perform test.act_as('00000000-0000-0000-0000-00000000000a');
  begin
    perform public.set_stats_viewer_access('00000000-0000-0000-0000-0000000000ff', p_show_phone => true);
    raise exception 'FAIL - set_stats_viewer_access accepted an unknown login';
  exception when no_data_found then
    perform test.ok(true, 'admin: an unknown login is refused, nothing is created');
  end;
  begin
    perform public.set_stats_viewer_access('00000000-0000-0000-0000-00000000000d', p_show_phone => true);
    raise exception 'FAIL - set_stats_viewer_access turned a non-viewer into one';
  exception when no_data_found then
    perform test.ok(true, 'admin: a login that is not a viewer cannot be given access through here');
  end;
end $$;
rollback;

-- A viewer cannot use the Team functions, not even on their own row.
begin;
set local role authenticated;
do $$
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000b');
  begin
    perform public.set_stats_viewer_access('00000000-0000-0000-0000-00000000000b',
      p_show_phone => true, p_show_medical => true);
    raise exception 'FAIL - a viewer switched on their own access';
  exception when insufficient_privilege then
    perform test.ok(true, 'viewer: set_stats_viewer_access errors, even for their own row');
  end;
  begin
    perform * from public.list_stats_viewers();
    raise exception 'FAIL - a viewer listed the viewers';
  exception when insufficient_privilege then
    perform test.ok(true, 'viewer: list_stats_viewers errors');
  end;
end $$;
reset role;
do $$
begin
  perform test.ok(
    (select not (v.show_phone or v.show_medical) and v.updated_at is null
       from public.stats_viewers v where v.user_id = '00000000-0000-0000-0000-00000000000b'),
    'viewer: their failed attempt changed nothing');
end $$;
rollback;

-- ── Applies over the list_runners() that is live ────────────────────────────
-- The live database has the 7 Nov list_runners() from branch
-- claude/funny-lovelace-9f4mrv (full phone for every viewer, a different
-- return type), which was never in this repo. Recreate it and re-run 0031:
-- it must replace it, not fail on "cannot change return type".
drop function public.list_runners(text);
create function public.list_runners(p_event_id text)
returns table (
  name text, category text, entry_type text, group_name text, payment_status text,
  amount_paid numeric, coupon_code text, razorpay_payment_id text, registered_at timestamptz,
  bib text, tshirt_size text, city text, phone text, email_masked text, paid_entry text
)
language sql
security definer
set search_path = public, pg_temp
as $$
  select null::text, null::text, null::text, null::text, null::text, null::numeric, null::text,
         null::text, null::timestamptz, null::text, null::text, null::text, r.phone, null::text, null::text
    from public.registrations r where r.event_id = p_event_id;
$$;
grant execute on function public.list_runners(text) to anon, authenticated;

\ir ../migrations/0031_viewer_field_access.sql

do $$
begin
  perform test.ok(pg_get_function_result('public.list_runners(text)'::regprocedure) like '%emergency_contact_name%',
    'live upgrade: 0031 replaces the 7 Nov list_runners() instead of failing on its different return type');
  perform test.ok(not has_function_privilege('anon', 'public.list_runners(text)', 'execute'),
    'live upgrade: anon cannot execute the replacement');
end $$;

begin;
set local role authenticated;
do $$
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000b');
  perform test.ok(
    (select x.phone = '******3210' from public.list_runners('access-2026') x where x.name = 'Asha Kulkarni'),
    'live upgrade: a viewer with phone off no longer gets the full number the 7 Nov version gave');
end $$;
rollback;

drop table test.asha;
drop table test.switches;

\ir cleanup.sql
