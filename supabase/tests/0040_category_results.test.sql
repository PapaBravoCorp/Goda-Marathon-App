-- Tests for 0040_category_results.sql: the public results carry gender, age
-- group and the ranks within them, and nothing more.

\set ON_ERROR_STOP 1

\ir helpers.sql

insert into public.events (id, name, results_published) values ('cat-2026', 'Category Run', true);

insert into public.race_results
  (event_id, bib, runner_name, category, gender, age_group, finish_time, category_rank, category_total,
   gender_rank, gender_total, age_rank, age_total, phone_last4) values
  ('cat-2026', '10001', 'Fast Woman', '10 Km Short', 'Female', '40 & above', '00:45:00', 3, 3, 1, 1, 1, 1, '1234'),
  ('cat-2026', '10002', 'Fast Man',   '10 Km Short', 'Male',   'Up to 39',   '00:40:00', 1, 3, 1, 2, 1, 1, null),
  ('cat-2026', '10003', 'No Age',     '10 Km Short', 'Male',   null,         '00:42:00', 2, 3, 2, 2, 1, 1, null);

begin;
set local role anon;
select test.act_as(null);
do $$
declare v jsonb;
begin
  select to_jsonb(p) into v from public.get_published_results('cat-2026') p where bib = '10001';
  perform test.ok(v->>'gender' = 'Female' and v->>'age_group' = '40 & above'
    and (v->>'gender_rank')::int = 1 and (v->>'gender_total')::int = 1
    and (v->>'age_rank')::int = 1 and (v->>'age_total')::int = 1, 'gender, age group and their ranks are public');
  perform test.ok((select array_agg(k order by k) from jsonb_object_keys(v) k) = array[
      'age_group', 'age_rank', 'age_total', 'bib', 'category', 'category_rank', 'category_total',
      'finish_status', 'finish_time', 'gender', 'gender_rank', 'gender_total', 'runner_name'],
    'and nothing else: no phone, date of birth or age');
  select to_jsonb(p) into v from public.get_published_results('cat-2026') p where bib = '10003';
  perform test.ok(v->>'age_group' is null and v->'age_rank' = 'null'::jsonb and (v->>'gender_rank')::int = 2,
    'a runner without an age group has no age-group rank, only a gender rank');
  perform test.ok((public.open_certificate('cat-2026', '10001', '1234')->'certificate'->>'age_group') = '40 & above',
    'an opened certificate carries the same line');
end $$;
rollback;

update public.events set results_published = false where id = 'cat-2026';
do $$
begin
  perform test.ok((select count(*) from public.get_published_results('cat-2026')) = 0, 'still nothing while results are hidden');
end $$;

delete from public.events where id = 'cat-2026';

\ir cleanup.sql
