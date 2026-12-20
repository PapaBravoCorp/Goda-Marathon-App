-- Tests for 0039_certificate_lock.sql: a certificate opens only with the last
-- 4 digits of the runner's phone, guessing is cut off, and nothing about the
-- phone leaves the database.

\set ON_ERROR_STOP 1

\ir helpers.sql

insert into public.events (id, name, results_published) values ('loc-2026', 'Lock Run', true);

set session_replication_role = replica;
insert into public.registrations (first_name, last_name, email, phone, category, payment_status, bib, event_id) values
  ('Asha',  'Kale',   'a@x.in', '+91 98765 43210', '21 Km Long', 'PAID',      '21001', 'loc-2026'),
  ('Ravi',  'More',   'b@x.in', '12345',           '21 Km Long', 'PAID',      '21002', 'loc-2026'),
  ('Wrong', 'Person', 'c@x.in', '9000001111',      '21 Km Long', 'CANCELLED', '21003', 'loc-2026'),
  ('Dev',   'Patil',  'd@x.in', '9000002222',      '21 Km Long', 'PAID',      '21004', 'loc-2026'),
  ('New',   'Number', 'e@x.in', '9000003333',      '21 Km Long', 'PAID',      '21005', 'loc-2026');
set session_replication_role = origin;

insert into public.race_results (event_id, bib, runner_name, category, finish_time, finish_status, category_rank, category_total, gender, phone_last4) values
  ('loc-2026', '21001', 'Asha Kale',   '21 Km Long', '01:00:00', 'FINISHED', 1, 4, 'Female', null),
  ('loc-2026', '21002', 'Ravi More',   '21 Km Long', '01:01:00', 'FINISHED', 2, 4, 'Male',   null),
  ('loc-2026', '21003', 'Spot Runner', '21 Km Long', '01:02:00', 'FINISHED', 3, 4, 'Male',   null),
  ('loc-2026', '21004', 'Dev Patil',   '21 Km Long', null,       'DNF',   null, 4, 'Male',   null),
  ('loc-2026', '21005', 'New Number',  '21 Km Long', '01:03:00', 'FINISHED', 4, 4, 'Male',   '7777');

create function test.try(p_bib text, p_digits text) returns text
language sql as $$ select public.open_certificate('loc-2026', p_bib, p_digits)->>'status' $$;
grant execute on function test.try(text, text) to anon;

begin;
set local role anon;
select test.act_as(null);
do $$
declare v jsonb;
begin
  v := public.open_certificate('loc-2026', '21001', '3210');
  perform test.ok(v->>'status' = 'ok', 'the right digits open it, whatever spaces and +91 the phone was typed with');
  perform test.ok(v->'certificate' = (select to_jsonb(p) from public.get_published_results('loc-2026') p where p.bib = '21001'),
    'it returns exactly the public result line, so no phone, gender or age group');
  perform test.ok(v::text not like '%3210%', 'the digits are not in the answer');

  perform test.ok(test.try('21001', '0000') = 'wrong', 'wrong digits do not');
  perform test.ok(not (public.open_certificate('loc-2026', '21001', '0001') ? 'certificate'), 'a wrong try returns no certificate');
  perform test.ok(test.try('21001', '1111') = 'wrong', 'another runner''s digits do not');
  perform test.ok(test.try('21001', '') = 'incomplete' and test.try('21001', null) = 'incomplete'
    and test.try('21001', '321') = 'incomplete' and test.try('21001', '9876543210') = 'incomplete',
    'anything but 4 digits is asked for again');

  perform test.ok(test.try('21002', '2345') = 'no_phone', 'a registration without a full phone number says so');
  perform test.ok(test.try('21003', '1111') = 'no_phone', 'a cancelled entry''s phone does not open a spot runner''s certificate');
  perform test.ok(test.try('21004', '2222') = 'not_found', 'no certificate for a runner who did not finish');
  perform test.ok(test.try('99999', '1234') = 'not_found', 'nor for a bib without a result');
  perform test.ok(test.try('21005', '7777') = 'ok' and test.try('21005', '3333') = 'wrong',
    'digits set by an organiser replace the registration''s');

  perform test.ok(not has_table_privilege('anon', 'public.race_results', 'SELECT'), 'the public cannot read the table behind it');
end $$;
rollback;

-- Guessing is cut off, for right answers too, and opens again after an hour.
begin;
set local role anon;
do $$
declare v jsonb;
begin
  perform test.ok(test.try('21001', '0001') = 'wrong' and test.try('21001', '0002') = 'wrong', 'wrong tries are counted');
  perform test.ok(test.try('21001', '3210') = 'ok', 'the right digits still work before the limit');
  perform test.ok(test.try('21001', '12') = 'incomplete', 'an incomplete entry');
  for i in 1..4 loop v := public.open_certificate('loc-2026', '21001', lpad(i::text, 4, '0')); end loop;
  perform test.ok(v->>'status' = 'wrong' and (v->>'tries_left')::int = 1, 'and the right digits start the count again: four wrong leaves one');
  perform test.ok(test.try('21001', '0005') = 'too_many', 'the fifth wrong try closes it');
  perform test.ok(test.try('21001', '3210') = 'too_many', 'then even the right digits wait');
  perform test.ok(test.try('21005', '7777') = 'ok', 'other bibs are not affected');
end $$;
reset role;
update public.race_results set wrong_tries_since = now() - interval '61 minutes' where event_id = 'loc-2026' and bib = '21001';
set local role anon;
do $$
begin
  perform test.ok(test.try('21001', '3210') = 'ok', 'an hour later it opens again');
end $$;
rollback;

-- A spot runner's number, set by an organiser; and an organiser's correction.
update public.race_results set phone_last4 = '4321' where event_id = 'loc-2026' and bib = '21003';
set session_replication_role = replica;
update public.registrations set phone = '9000004444' where email = 'b@x.in';
set session_replication_role = origin;
do $$
begin
  perform test.ok(test.try('21003', '4321') = 'ok', 'a spot runner''s certificate opens once their digits are set');
  perform test.ok(test.try('21002', '4444') = 'ok', 'a phone corrected in Registrations works straight away');
end $$;

do $$
begin
  update public.race_results set phone_last4 = '12a4' where event_id = 'loc-2026' and bib = '21003';
  perform test.ok(false, 'phone_last4 must be 4 digits');
exception when check_violation then
  perform test.ok(true, 'phone_last4 must be 4 digits');
end $$;

update public.events set results_published = false where id = 'loc-2026';
do $$
begin
  perform test.ok(test.try('21001', '3210') = 'not_found', 'nothing opens while results are hidden');
end $$;

set session_replication_role = replica;
delete from public.registrations where event_id = 'loc-2026';
set session_replication_role = origin;
delete from public.events where id = 'loc-2026';

\ir cleanup.sql
