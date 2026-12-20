-- Tests for 0038_results_follow_registrations.sql: the public name follows the
-- paid registration on the same bib; everything else stays the timing
-- partner's; nothing but the name leaves registrations.

\set ON_ERROR_STOP 1

\ir helpers.sql

insert into public.events (id, name, results_published) values ('fol-2026', 'Follow Run', true), ('fol-2025', 'Earlier Run', true);

set session_replication_role = replica;
insert into public.registrations (first_name, last_name, email, category, payment_status, bib, event_id) values
  ('MANIK',  'NIKAM',          'a@x.in', '21 Km Long', 'PAID',      '21001', 'fol-2026'),
  ('Hemant', 'Kumar  Marsale', 'b@x.in', '21 Km Long', 'PAID',      '21002', 'fol-2026'),
  ('Wrong',  'Person',         'c@x.in', '21 Km Long', 'CANCELLED', '21003', 'fol-2026'),
  ('Other',  'Event',          'd@x.in', '21 Km Long', 'PAID',      '21004', 'fol-2025');
set session_replication_role = origin;

insert into public.race_results (event_id, bib, runner_name, category, finish_time, category_rank, category_total) values
  ('fol-2026', '21001', 'Manik Nikam',  '21 Km Long', '01:00:00', 1, 4),
  ('fol-2026', '21002', 'Hemant Kumar', '21 Km Long', '01:01:00', 2, 4),
  ('fol-2026', '21003', 'Spot Runner',  '21 Km Long', '01:02:00', 3, 4),
  ('fol-2026', '21004', 'Same Bib',     '21 Km Long', '01:03:00', 4, 4);

create function test.shown(p_bib text) returns text
language sql as $$ select runner_name from public.get_published_results('fol-2026') where bib = p_bib $$;
grant execute on function test.shown(text) to anon;

begin;
set local role anon;
select test.act_as(null);
do $$
begin
  perform test.ok((select count(*) from public.get_published_results('fol-2026')) = 4, 'every result is returned once');
  perform test.ok(test.shown('21001') = 'Manik Nikam', 'a name that differs only in capitals keeps the clean version');
  perform test.ok(test.shown('21002') = 'Hemant Kumar Marsale', 'otherwise the registration''s name is shown, spaces tidied');
  perform test.ok(test.shown('21003') = 'Spot Runner', 'a cancelled entry does not lend its name');
  perform test.ok(test.shown('21004') = 'Same Bib', 'the same bib in another event does not lend its name');
  perform test.ok((select finish_time || ' ' || category_rank from public.get_published_results('fol-2026') where bib = '21002') = '01:01:00 2',
    'time and rank stay the timing partner''s');
end $$;
rollback;

-- An organiser corrects a name in Admin -> Registrations.
set session_replication_role = replica;
update public.registrations set first_name = 'Manik', last_name = 'D. Nikam' where email = 'a@x.in';
set session_replication_role = origin;
do $$
begin
  perform test.ok(test.shown('21001') = 'Manik D. Nikam', 'a corrected name shows on the result straight away');
end $$;

update public.events set results_published = false where id = 'fol-2026';
do $$
begin
  perform test.ok((select count(*) from public.get_published_results('fol-2026')) = 0, 'still nothing while results are hidden');
end $$;

set session_replication_role = replica;
delete from public.registrations where event_id like 'fol-%';
set session_replication_role = origin;
delete from public.events where id like 'fol-%';

\ir cleanup.sql
