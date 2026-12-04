-- Rollback for 0032_prize_money.sql.
--
-- Removes the prize columns from events and event_categories, and with them
-- every amount saved in Admin -> Prizes. No registration, payment or other
-- setting is touched. The site keeps working without them: it stops showing
-- prize money, and Admin -> Prizes asks for 0032 again.

begin;

alter table public.events
  drop constraint if exists events_prize_purse_check,
  drop constraint if exists events_prize_tagline_check,
  drop constraint if exists events_prize_groups_check;

alter table public.events
  drop column if exists prizes_visible,
  drop column if exists prize_purse,
  drop column if exists prize_tagline,
  drop column if exists prize_groups;

alter table public.event_categories
  drop constraint if exists event_categories_prize_amounts_check,
  drop constraint if exists event_categories_prize_note_check;

alter table public.event_categories
  drop column if exists prize_amounts,
  drop column if exists prize_note;

commit;
