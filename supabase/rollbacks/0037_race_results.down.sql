-- Rollback for 0037_race_results.sql.
--
-- Drops race_results and every result in it, and puts 0008's
-- get_published_results() back, which reads finish times from registrations
-- (none are stored there, so /results goes back to "not published yet").
-- Export the table first if the results are wanted. Entries, payments, bibs and
-- emails are not touched.

begin;

drop function if exists public.get_published_results(text);
drop table if exists public.race_results;

create or replace function public.get_published_results(p_event_id text)
returns table (
  bib           text,
  runner_name   text,
  category      text,
  finish_time   text,
  finish_status text,
  category_rank integer,
  overall_rank  integer
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with published as (
    select r.*
    from public.registrations r
    join public.events e on e.id = r.event_id
    where r.event_id = p_event_id
      and e.results_published is true
      and r.payment_status not in ('CANCELLED')
      and r.finish_status in ('FINISHED', 'DNF', 'DNS', 'DQ')
  )
  select
    p.bib,
    trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')),
    p.category,
    -- HH:MM:SS, so a 4-hour marathon does not render as "04:00:00" in one
    -- place and "4:0:0" in another.
    case when p.finish_time is null then null
         else to_char(p.finish_time, 'HH24:MI:SS') end,
    p.finish_status,
    case when p.finish_status = 'FINISHED' and p.finish_time is not null
         then rank() over (
           partition by p.category
           order by p.finish_time
         )::integer end,
    case when p.finish_status = 'FINISHED' and p.finish_time is not null
         then rank() over (order by p.finish_time)::integer end
  from published p
  order by
    case when p.finish_status = 'FINISHED' and p.finish_time is not null then 0 else 1 end,
    p.finish_time nulls last,
    p.bib;
$$;

revoke all on function public.get_published_results(text) from public;
grant execute on function public.get_published_results(text) to anon, authenticated;

comment on function public.get_published_results(text) is
  'Public results board. Empty until events.results_published is true. Exposes bib, name, category, time and rank only -- never contact, medical or address data.';

commit;
