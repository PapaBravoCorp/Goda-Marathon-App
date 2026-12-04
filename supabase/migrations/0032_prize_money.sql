-- 0032_prize_money.sql
--
-- Prize money, edited in Admin -> Prizes instead of in code. Feeds the
-- homepage prize band, the prize line on each category card and the Prize
-- Money block on Event Details.
--
-- Per edition (events):
--   prizes_visible  show prize money on the site at all. Off hides it all
--                   without losing the amounts.
--   prize_purse     the headline figure in rupees. NULL shows the cash prizes
--                   added up (each category's amounts x the number of groups).
--   prize_tagline   the line under the headline. NULL shows none.
--   prize_groups    the groups every place's prize is paid in, e.g.
--                   Men · Below 40. Empty means one overall prize per place.
--
-- Per category (event_categories):
--   prize_amounts   cash per place in rupees: {1st, 2nd, 3rd, ...}, up to 5.
--                   Empty means no cash prize.
--   prize_note      a prize that is not cash, e.g. "Gift hampers".
--
-- On its first run only, the current event is filled in with the prizes from
-- the Sakal x G5 poster, so the site shows what it showed before (when the
-- amounts were in code). A re-run never overwrites what an admin has saved.
--
-- Additive: nothing existing is modified. The policies and grants on events
-- and event_categories (0009) cover new columns: everyone reads, only an admin
-- updates.
--
-- Run BEFORE deploying the matching frontend; until it runs, the new
-- frontend hides the prize band and Admin -> Prizes says this file is needed.
-- Rollback: supabase/rollbacks/0032_prize_money.down.sql. Safe to re-run.

begin;

-- Whether the columns are new, decided before they are added: the seed at the
-- end runs only then.
create temporary table _0032_run on commit drop as
  select not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'events' and column_name = 'prizes_visible'
  ) as first_run;

alter table public.events
  add column if not exists prizes_visible boolean not null default false,
  add column if not exists prize_purse    integer,
  add column if not exists prize_tagline  text,
  add column if not exists prize_groups   text[] not null default '{}';

alter table public.event_categories
  add column if not exists prize_amounts integer[] not null default '{}',
  add column if not exists prize_note    text;

do $$
begin
  -- The limits match the fields in Admin -> Prizes (PrizeManager.jsx).
  if not exists (select 1 from pg_constraint where conname = 'events_prize_purse_check') then
    alter table public.events add constraint events_prize_purse_check
      check (prize_purse is null or prize_purse between 0 and 100000000);
  end if;

  if not exists (select 1 from pg_constraint where conname = 'events_prize_tagline_check') then
    alter table public.events add constraint events_prize_tagline_check
      check (prize_tagline is null or char_length(prize_tagline) between 1 and 80);
  end if;

  -- Up to 8 groups. A CHECK cannot look inside each label (no subqueries), so
  -- the admin form trims them, drops blanks and caps each at 40 characters.
  if not exists (select 1 from pg_constraint where conname = 'events_prize_groups_check') then
    alter table public.events add constraint events_prize_groups_check
      check (cardinality(prize_groups) <= 8 and array_position(prize_groups, null) is null);
  end if;

  -- 1st to 5th place, each a whole number of rupees above zero. No gaps: a
  -- place without a prize ends the list.
  if not exists (select 1 from pg_constraint where conname = 'event_categories_prize_amounts_check') then
    alter table public.event_categories add constraint event_categories_prize_amounts_check
      check (
        cardinality(prize_amounts) <= 5
        and array_position(prize_amounts, null) is null
        and 0 < all (prize_amounts)
        and 10000000 >= all (prize_amounts)
      );
  end if;

  if not exists (select 1 from pg_constraint where conname = 'event_categories_prize_note_check') then
    alter table public.event_categories add constraint event_categories_prize_note_check
      check (prize_note is null or char_length(prize_note) between 1 and 60);
  end if;
end $$;

comment on column public.events.prizes_visible is
  'Show prize money on the site (homepage band, category cards, Event Details). Off hides it without losing the amounts.';
comment on column public.events.prize_purse is
  'Headline prize purse in rupees. NULL shows the cash prizes added up: each category''s prize_amounts times the number of prize_groups (at least 1).';
comment on column public.events.prize_tagline is
  'Line under the prize purse, e.g. "Up for grabs. Are you in?". NULL shows none. At most 80 characters.';
comment on column public.events.prize_groups is
  'Groups each place''s prize is paid in, e.g. {"Men · Below 40","Women · Below 40"}. Empty means one overall prize per place. At most 8; the admin form keeps each to 40 characters.';
comment on column public.event_categories.prize_amounts is
  'Cash prize per place in rupees, 1st first: {15000,5000}. Paid in every one of the event''s prize_groups. Empty means no cash prize. At most 5 places.';
comment on column public.event_categories.prize_note is
  'A prize that is not cash, shown with the category, e.g. "Gift hampers". At most 60 characters.';

-- ── First run only: the current edition's prizes from the poster ────────────
-- Dynamic SQL because is_current was added in the dashboard, not by a
-- migration, so it may not exist (it does not in supabase/tests).
do $$
begin
  if not (select first_run from _0032_run) then return; end if;
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'events' and column_name = 'is_current'
  ) then return; end if;

  execute $sql$
    update public.events
       set prizes_visible = true,
           prize_purse    = 300000,
           prize_tagline  = 'Up for grabs. Are you in?',
           prize_groups   = array['Men · Below 40', 'Men · Above 40', 'Women · Below 40', 'Women · Above 40']
     where is_current
  $sql$;

  -- Matched on the first number in the distance ("21 Km" -> 21), the same
  -- way the site reads it.
  execute $sql$
    update public.event_categories c
       set prize_amounts = case round(substring(c.distance from '\d+(?:\.\d+)?')::numeric)
                             when 21 then array[15000, 5000]
                             when 15 then array[10000, 3000]
                             when 10 then array[7000, 2000]
                             else c.prize_amounts
                           end,
           prize_note    = case when round(substring(c.distance from '\d+(?:\.\d+)?')::numeric) in (3, 5)
                                then 'Gift hampers' else c.prize_note end
      from public.events e
     where c.event_id = e.id
       and e.is_current
       and substring(c.distance from '\d+(?:\.\d+)?') is not null
  $sql$;
end $$;

commit;
