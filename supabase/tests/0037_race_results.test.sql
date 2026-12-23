-- Tests for 0037_race_results.sql: results are hidden until published, the
-- public sees only what the Privacy Policy says results show (see also 0040), ranks come out
-- as they went in, and nobody but an admin can read or change the table.

\set ON_ERROR_STOP 1

\ir helpers.sql

insert into public.events (id, name) values ('res-2026', 'Result Run'), ('res-2025', 'Earlier Run');

insert into public.race_results
  (event_id, bib, runner_name, category, gender, age_group, finish_time, finish_status,
   category_rank, category_total, gender_rank, gender_total, age_rank, age_total, source) values
  ('res-2026', '21002', 'Second Runner', '21 Km Long',  'Female', 'Up to 39',   '01:24:06', 'FINISHED', 2, 4, 1, 1, 1, 1, 'test'),
  ('res-2026', '21001', 'First Runner',  '21 Km Long',  'Male',   '40 & above', '01:23:33', 'FINISHED', 1, 4, 1, 3, 1, 1, 'test'),
  -- Ranked 4th of 4: the 3rd was missing from the timing partner's file.
  ('res-2026', '21004', 'Fourth Runner', '21 Km Long',  'Male',   'Up to 39',   '13:05:09', 'FINISHED', 4, 4, 3, 3, 2, 2, 'test'),
  ('res-2026', '5001',  'Fun Runner',    '5Km Short',   null,     null,         null,       'FINISHED', null, null, null, null, null, null, 'test'),
  ('res-2025', '21001', 'Old Runner',    '21 Km Long',  'Male',   'Up to 39',   '02:00:00', 'FINISHED', 1, 1, 1, 1, 1, 1, 'test');

do $$
begin
  perform test.ok((select count(*) from public.get_published_results('res-2026')) = 0,
    'nothing is returned before results are published');
end $$;

update public.events set results_published = true where id = 'res-2026';

begin;
set local role anon;
select test.act_as(null);
do $$
declare
  v_row record;
  v_refused boolean := false;
begin
  perform test.ok((select count(*) from public.get_published_results('res-2026')) = 4,
    'a visitor gets every published result of the event');
  perform test.ok((select count(*) from public.get_published_results('res-2025')) = 0,
    'another event stays hidden');

  select * into v_row from public.get_published_results('res-2026') where bib = '21001';
  perform test.ok(v_row.runner_name = 'First Runner' and v_row.finish_time = '01:23:33'
    and v_row.category_rank = 1 and v_row.category_total = 4, 'a result carries name, time and rank');
  perform test.ok((select finish_time from public.get_published_results('res-2026') where bib = '21004') = '13:05:09',
    'a time past noon is not shown on a 12-hour clock');
  perform test.ok((select category_rank from public.get_published_results('res-2026') where bib = '21004') = 4,
    'a gap in the ranks is kept, not renumbered');
  perform test.ok((select finish_time is null and finish_status = 'FINISHED'
                     from public.get_published_results('res-2026') where bib = '5001'),
    'a finisher without a chip time is returned without one');
  -- Gender and age group became public in 0040; tested there.
  perform test.ok(not (to_jsonb(v_row) ?| array['phone_last4', 'wrong_tries', 'source']),
    'nothing about the certificate lock or the source file is public');

  begin
    perform count(*) from public.race_results;
  exception when insufficient_privilege then v_refused := true;
  end;
  perform test.ok(v_refused, 'a visitor cannot read the table itself');
end $$;
rollback;

begin;
set local role authenticated;
select test.act_as('00000000-0000-0000-0000-00000000000d');
do $$
declare v_refused boolean := false;
begin
  perform test.ok((select count(*) from public.race_results) = 0, 'a signed-in stranger reads no rows');
  begin
    insert into public.race_results (event_id, bib, runner_name, category) values ('res-2026', '1', 'X', 'Y');
  exception when insufficient_privilege then v_refused := true;
  end;
  perform test.ok(v_refused, 'a signed-in stranger cannot add a result');
end $$;
rollback;

begin;
set local role authenticated;
select test.act_as('00000000-0000-0000-0000-00000000000a');
do $$
begin
  perform test.ok((select count(*) from public.race_results where event_id = 'res-2026') = 4, 'an admin reads every result');
  insert into public.race_results (event_id, bib, runner_name, category, finish_time)
  values ('res-2026', '21001', 'First Runner', '21 Km Long', '01:23:30')
  on conflict (event_id, bib) do update set finish_time = excluded.finish_time;
  perform test.ok((select finish_time from public.get_published_results('res-2026') where bib = '21001') = '01:23:30',
    'a correction by an admin replaces the result');
end $$;
rollback;

delete from public.events where id in ('res-2026', 'res-2025');
do $$
begin
  perform test.ok((select count(*) from public.race_results) = 0, 'deleting an event removes its results');
end $$;

\ir cleanup.sql
