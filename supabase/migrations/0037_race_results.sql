-- 0037_race_results.sql
--
-- Official results as the timing partner issued them, and what the certificate
-- pages need from them.
--
-- 0008 put finish times on registrations. That does not fit race day:
--
--   * runners who entered on the spot have a bib and a time but no row in
--     registrations (11 of the 308 timed finishers in 2026);
--   * ranks come from the timing partner. Recomputing them here would renumber
--     everyone whenever a runner is missing from the file we were given;
--   * a corrected file should replace the old one without touching entries,
--     payments, bibs or emails.
--
-- So results get their own table, keyed by event and bib. registrations is not
-- read or changed by anything here.
--
-- Nothing becomes public by running this: get_published_results() still returns
-- nothing until events.results_published is true.
--
-- Loading or correcting results (SQL editor; safe to repeat):
--
--   insert into public.race_results (event_id, bib, runner_name, category, ...)
--   values (...)
--   on conflict (event_id, bib) do update set ...;
--
-- Publish:   update public.events set results_published = true,
--                   results_published_at = now() where id = 'goda-2026';
-- Take down: update public.events set results_published = false where id = '...';
--
-- Safe to re-run. Rollback: supabase/rollbacks/0037_race_results.down.sql

begin;

create table if not exists public.race_results (
  id             uuid primary key default gen_random_uuid(),
  event_id       text not null references public.events(id) on delete cascade,
  bib            text not null,
  runner_name    text not null,
  category       text not null,
  gender         text,
  age_group      text,
  finish_time    interval,
  finish_status  text not null default 'FINISHED',
  category_rank  integer,
  category_total integer,
  gender_rank    integer,
  gender_total   integer,
  age_rank       integer,
  age_total      integer,
  source         text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint race_results_event_bib_key unique (event_id, bib),
  constraint race_results_name_check check (btrim(runner_name) <> ''),
  constraint race_results_gender_check check (gender in ('Male', 'Female')),
  constraint race_results_status_check check (finish_status in ('FINISHED', 'DNF', 'DNS', 'DQ')),
  constraint race_results_time_check check (finish_time is null or finish_time > interval '0')
);

comment on table public.race_results is
  'Official results per event and bib, as issued by the timing partner (0037). Public only through get_published_results(), and only once events.results_published is true. Independent of registrations: on-the-spot entries have a result and no registration.';
comment on column public.race_results.category is
  'The event category''s name, e.g. "21 Km Goda Mahayatra". The number at its start picks the certificate artwork.';
comment on column public.race_results.finish_time is
  'NULL for a finisher of a distance that is not chip timed: the certificate then says Finisher instead of a time.';
comment on column public.race_results.category_rank is
  'Rank as issued by the timing partner, never recomputed here. Gaps are possible: a runner may be ranked but missing from the file we were given.';

alter table public.race_results enable row level security;

drop policy if exists race_results_admin_all on public.race_results;
create policy race_results_admin_all on public.race_results
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

revoke all on public.race_results from anon;

-- Replaces 0008's version, which read registrations. Dropped first because the
-- returned columns change. Same name and argument, so nothing else has to move.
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
    r.bib, r.runner_name, r.category,
    to_char(r.finish_time, 'HH24:MI:SS'),
    r.finish_status, r.category_rank, r.category_total
  from public.race_results r
  join public.events e on e.id = r.event_id
  where r.event_id = p_event_id
    and e.results_published is true
  order by r.category, r.category_rank nulls last, r.finish_time nulls last, r.bib;
$$;

revoke all on function public.get_published_results(text) from public;
grant execute on function public.get_published_results(text) to anon, authenticated;

-- The columns are the Privacy Policy's promise to runners: results "show your
-- bib number, name, category, finish time and rank, and nothing else". Gender,
-- age group and the ranks within them are stored for the prize list and stay
-- behind is_admin(). Change the policy first if they are ever to be shown.
comment on function public.get_published_results(text) is
  'Public results board and certificates. Empty until events.results_published is true. Returns exactly what the Privacy Policy says results show: bib, name, category, time and overall rank. Not gender or age group.';

commit;
