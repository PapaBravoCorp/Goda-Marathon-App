-- 0040_category_results.sql
--
-- Results by gender and age group, the way the timing partner issues them and
-- prizes are paid: the public results now also carry each finisher's gender,
-- age group (Up to 39, 40 & above) and their rank within each, alongside the
-- overall rank. The Results page shows the first three overall and in each
-- group; everyone else finds their full result by bib or name.
--
-- The Privacy Policy and Terms were changed in the same release to say results
-- show these. Nothing else is added: no date of birth, no age, no contact.
-- Runners without an age group (no date of birth given) have it empty and are
-- ranked by gender only.
--
-- Replaces get_published_results() (dropped first because the returned columns
-- change; same name and argument). Still empty until events.results_published
-- is true; names still follow the paid registration (0038). open_certificate()
-- (0039) returns the same line.
--
-- Safe to re-run. Rollback: supabase/rollbacks/0040_category_results.down.sql

begin;

drop function if exists public.get_published_results(text);

create function public.get_published_results(p_event_id text)
returns table (
  bib            text,
  runner_name    text,
  category       text,
  finish_time    text,
  finish_status  text,
  category_rank  integer,
  category_total integer,
  gender         text,
  age_group      text,
  gender_rank    integer,
  gender_total   integer,
  age_rank       integer,
  age_total      integer
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    r.bib,
    case when nullif(n.full_name, '') is null or lower(n.full_name) = lower(r.runner_name)
         then r.runner_name else n.full_name end,
    r.category,
    to_char(r.finish_time, 'HH24:MI:SS'),
    r.finish_status, r.category_rank, r.category_total,
    r.gender, r.age_group, r.gender_rank, r.gender_total,
    -- A rank in an age group means nothing without the group.
    case when r.age_group is not null then r.age_rank end,
    case when r.age_group is not null then r.age_total end
  from public.race_results r
  join public.events e on e.id = r.event_id
  -- At most one row per result: registrations_event_bib_key.
  left join public.registrations g
    on g.event_id = r.event_id and g.bib = r.bib and g.payment_status = 'PAID'
  cross join lateral (
    select regexp_replace(btrim(g.first_name || ' ' || coalesce(g.last_name, '')), '\s+', ' ', 'g') as full_name
  ) n
  where r.event_id = p_event_id
    and e.results_published is true
  order by r.category, r.category_rank nulls last, r.finish_time nulls last, r.bib;
$$;

revoke all on function public.get_published_results(text) from public;
grant execute on function public.get_published_results(text) to anon, authenticated;

comment on function public.get_published_results(text) is
  'Public results board and certificates. Empty until events.results_published is true. Returns what the Privacy Policy says results show: bib, name, category, time, gender, age group, and rank overall, by gender and in the age group (0040). The name follows the paid registration with the same bib (0038).';

commit;
