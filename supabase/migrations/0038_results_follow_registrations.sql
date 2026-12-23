-- 0038_results_follow_registrations.sql
--
-- The name on the results page and the certificate follows the registration
-- with the same bib, so correcting a runner's name in Admin -> Registrations
-- corrects it there too. Bib, time, rank and distance still come from the
-- timing partner (race_results, 0037) and are never changed by a registration.
--
-- Which name is shown:
--
--   * no paid registration on that bib (an on-the-spot entry): the timing
--     partner's;
--   * the same name in different capitals: the timing partner's, because
--     runners type "MANIK NIKAM" and "saurabh tamhane" when they register;
--   * anything else: the registration's, exactly as it is written there.
--
-- Nothing is copied or stored, so there is nothing to keep in step.
-- Still empty until events.results_published is true, and still returns only
-- what the Privacy Policy says results show: of the registration, the name and
-- nothing else.
--
-- Replaces get_published_results() only. Safe to re-run.
-- Rollback: supabase/rollbacks/0038_results_follow_registrations.down.sql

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
    r.bib,
    case when nullif(n.full_name, '') is null or lower(n.full_name) = lower(r.runner_name)
         then r.runner_name else n.full_name end,
    r.category,
    to_char(r.finish_time, 'HH24:MI:SS'),
    r.finish_status, r.category_rank, r.category_total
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

comment on function public.get_published_results(text) is
  'Public results board and certificates. Empty until events.results_published is true. Returns exactly what the Privacy Policy says results show: bib, name, category, time and overall rank. Not gender or age group. The name follows the paid registration with the same bib (0038).';
