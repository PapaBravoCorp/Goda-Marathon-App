-- Rollback for 0038_results_follow_registrations.sql.
--
-- Puts 0037's get_published_results() back: names as the timing partner wrote
-- them, whatever the registration says. No result or registration is touched.

create or replace function public.get_published_results(p_event_id text)
returns table (
  bib            text,
  runner_name    text,
  category       text,
  finish_time    text,
  finish_status  text,
  category_rank  integer,
  category_total integer
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    r.bib, r.runner_name, r.category,
    to_char(r.finish_time, 'HH24:MI:SS'),
    r.finish_status, r.category_rank, r.category_total
  from public.race_results r
  join public.events e on e.id = r.event_id
  where r.event_id = p_event_id
    and e.results_published is true
  order by r.category, r.category_rank nulls last, r.finish_time nulls last, r.bib;
$$;

comment on function public.get_published_results(text) is
  'Public results board and certificates. Empty until events.results_published is true. Returns exactly what the Privacy Policy says results show: bib, name, category, time and overall rank. Not gender or age group.';
