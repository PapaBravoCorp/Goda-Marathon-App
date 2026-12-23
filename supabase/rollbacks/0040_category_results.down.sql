-- Rollback for 0040_category_results.sql.
--
-- Puts 0038's get_published_results() back: bib, name, category, time and
-- overall rank only. Put the site's earlier version back as well, and the
-- Privacy Policy wording with it. No result or registration is touched.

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
  'Public results board and certificates. Empty until events.results_published is true. Returns exactly what the Privacy Policy says results show: bib, name, category, time and overall rank. Not gender or age group. The name follows the paid registration with the same bib (0038).';

commit;
