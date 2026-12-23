-- Tests for 0032_prize_money.sql: the prize columns' defaults and limits, and
-- that only an admin can change them. Run by run-db-tests.sh after every
-- migration. Same pattern as 0026: fixtures as the owner, then each block acts
-- as one caller and rolls back.

\set ON_ERROR_STOP 1

\ir helpers.sql

set session_replication_role = replica;
insert into public.events (id, name) values ('prize-2026', 'Prize Test Run');
insert into public.event_categories (event_id, name, distance, price, bib_start, bib_end) values
  ('prize-2026', '21 Km Test', '21 Km', 1799, 21001, 21999),
  ('prize-2026', '3 Km Test', '3 Km', 599, 3001, 3999);
set session_replication_role = origin;

-- ── Defaults and limits (as the owner) ──────────────────────────────────────
do $$
begin
  perform test.ok(
    (select not prizes_visible and prize_purse is null and prize_tagline is null and prize_groups = '{}'
       from public.events where id = 'prize-2026'),
    'events: a new edition starts with prize money hidden, no purse, no tagline, no groups');
  perform test.ok(
    (select bool_and(prize_amounts = '{}' and prize_note is null)
       from public.event_categories where event_id = 'prize-2026'),
    'event_categories: a new category has no prizes');

  update public.event_categories set prize_amounts = '{15000,5000,2000}', prize_note = 'Trophy too'
   where event_id = 'prize-2026' and distance = '21 Km';
  perform test.ok(true, 'event_categories: 1st/2nd/3rd amounts and a note save');

  update public.events
     set prizes_visible = true, prize_purse = 300000, prize_tagline = 'Up for grabs. Are you in?',
         prize_groups = array['Men · Below 40', 'Men · Above 40', 'Women · Below 40', 'Women · Above 40']
   where id = 'prize-2026';
  perform test.ok(true, 'events: visibility, purse, tagline and four groups save');

  begin
    update public.event_categories set prize_amounts = '{5000,0}' where distance = '21 Km' and event_id = 'prize-2026';
    perform test.ok(false, 'constraint: a prize of zero is refused');
  exception when check_violation then
    perform test.ok(true, 'constraint: a prize of zero is refused');
  end;

  begin
    update public.event_categories set prize_amounts = '{5000,-1}' where distance = '21 Km' and event_id = 'prize-2026';
    perform test.ok(false, 'constraint: a negative prize is refused');
  exception when check_violation then
    perform test.ok(true, 'constraint: a negative prize is refused');
  end;

  begin
    update public.event_categories set prize_amounts = array[5000, null] where distance = '21 Km' and event_id = 'prize-2026';
    perform test.ok(false, 'constraint: a gap (NULL place) is refused');
  exception when check_violation then
    perform test.ok(true, 'constraint: a gap (NULL place) is refused');
  end;

  begin
    update public.event_categories set prize_amounts = '{6,5,4,3,2,1}' where distance = '21 Km' and event_id = 'prize-2026';
    perform test.ok(false, 'constraint: more than 5 places is refused');
  exception when check_violation then
    perform test.ok(true, 'constraint: more than 5 places is refused');
  end;

  begin
    update public.event_categories set prize_note = repeat('x', 61) where distance = '3 Km' and event_id = 'prize-2026';
    perform test.ok(false, 'constraint: a note over 60 characters is refused');
  exception when check_violation then
    perform test.ok(true, 'constraint: a note over 60 characters is refused');
  end;

  begin
    update public.events set prize_purse = -1 where id = 'prize-2026';
    perform test.ok(false, 'constraint: a negative purse is refused');
  exception when check_violation then
    perform test.ok(true, 'constraint: a negative purse is refused');
  end;

  begin
    update public.events set prize_tagline = repeat('x', 81) where id = 'prize-2026';
    perform test.ok(false, 'constraint: a tagline over 80 characters is refused');
  exception when check_violation then
    perform test.ok(true, 'constraint: a tagline over 80 characters is refused');
  end;

  begin
    update public.events set prize_groups = array['a','b','c','d','e','f','g','h','i'] where id = 'prize-2026';
    perform test.ok(false, 'constraint: more than 8 groups is refused');
  exception when check_violation then
    perform test.ok(true, 'constraint: more than 8 groups is refused');
  end;
end $$;

-- ── Anyone can read the prizes (anon) ───────────────────────────────────────
begin;
set local role anon;
do $$
begin
  perform test.act_as(null);
  perform test.ok(
    (select prize_purse = 300000 and cardinality(prize_groups) = 4 from public.events where id = 'prize-2026'),
    'anon: reads the purse and groups');
  perform test.ok(
    (select prize_amounts = '{15000,5000,2000}' from public.event_categories
      where event_id = 'prize-2026' and distance = '21 Km'),
    'anon: reads a category''s amounts');
end $$;
rollback;

-- ── Only an admin can change them ───────────────────────────────────────────
begin;
set local role anon;
do $$
begin
  perform test.act_as(null);
  begin
    update public.events set prize_purse = 1 where id = 'prize-2026';
    update public.event_categories set prize_amounts = '{1}' where event_id = 'prize-2026';
  exception when insufficient_privilege then
    null;
  end;
end $$;
rollback;

begin;
set local role authenticated;
do $$
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000d');
  begin
    update public.events set prize_purse = 2 where id = 'prize-2026';
    update public.event_categories set prize_amounts = '{2}' where event_id = 'prize-2026';
  exception when insufficient_privilege then
    null;
  end;
end $$;
commit;

do $$
begin
  perform test.ok((select prize_purse = 300000 from public.events where id = 'prize-2026'),
    'anon and a signed-in non-admin: cannot change the purse');
  perform test.ok(
    (select prize_amounts = '{15000,5000,2000}' from public.event_categories
      where event_id = 'prize-2026' and distance = '21 Km'),
    'anon and a signed-in non-admin: cannot change a category''s amounts');
end $$;

begin;
set local role authenticated;
do $$
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000a');
  update public.events set prize_purse = 168000 where id = 'prize-2026';
end $$;
commit;

do $$
begin
  perform test.ok((select prize_purse = 168000 from public.events where id = 'prize-2026'),
    'admin: changes the purse');
end $$;

delete from public.events where id = 'prize-2026';

\ir cleanup.sql
