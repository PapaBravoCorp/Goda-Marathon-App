-- Tests for 0036_entry_channel.sql: every entry and group is WEBSITE or
-- OFFLINE; existing rows are tagged on the first run only; a fee-bearing
-- entry marked PAID without a Razorpay id becomes OFFLINE; an organiser's
-- explicit tag is kept; Admin -> Groups sees the tag.

\set ON_ERROR_STOP 1

\ir helpers.sql

-- ── 1. Existing rows: simulate a database from before 0036 ──────────────────

alter table public.registrations drop column entry_channel;
alter table public.registration_groups drop column entry_channel;

set session_replication_role = replica;

insert into public.events (id, name) values ('chan-2026', 'Channel Run');

insert into public.event_categories (event_id, name, price, bib_start, bib_end) values
  ('chan-2026', '10K', 1000, 10001, 10999),
  ('chan-2026', '5K',   500,  5001,  5999);

insert into public.registration_groups
  (group_code, event_id, captain_first_name, captain_email, payment_status, total, payment_ref) values
  ('CHAN-OFF', 'chan-2026', 'Anisha', 'anisha@club.in', 'PAID', 2000, 'OFFLINE-CLUB'),
  ('CHAN-WEB', 'chan-2026', 'Rohit',  'rohit@club.in',  'PAID', 2000, 'pay_GROUP1');

insert into public.registrations
  (first_name, last_name, email, category, payment_status, price, payment_ref, event_id) values
  ('Razor', 'Paid',    'razor@x.in',   '10K', 'PAID',      1000, 'pay_SOLO1',    'chan-2026'),
  ('Free',  'Code',    'free@x.in',    '10K', 'PAID',         0, null,           'chan-2026'),
  ('Hand',  'Marked',  'hand@x.in',    '10K', 'PAID',      1000, null,           'chan-2026'),
  ('Club',  'Member',  'member@x.in',  '5K',  'PAID',       500, 'OFFLINE-CLUB', 'chan-2026'),
  ('Still', 'Pending', 'pending@x.in', '10K', 'PENDING',   1000, null,           'chan-2026'),
  ('Gone',  'Away',    'gone@x.in',    '10K', 'CANCELLED', 1000, null,           'chan-2026');

set session_replication_role = origin;

\ir ../migrations/0036_entry_channel.sql

create function test.chan(p_email text) returns text
language sql as $$
  select entry_channel from public.registrations
   where email = p_email and event_id = 'chan-2026';
$$;

create function test.gchan(p_code text) returns text
language sql as $$
  select entry_channel from public.registration_groups where group_code = p_code;
$$;

do $$
begin
  perform test.ok(test.chan('razor@x.in') = 'WEBSITE', 'backfill: a Razorpay-paid entry is WEBSITE');
  perform test.ok(test.chan('free@x.in') = 'WEBSITE', 'backfill: an entry a code made free is WEBSITE');
  perform test.ok(test.chan('hand@x.in') = 'OFFLINE', 'backfill: a fee-bearing entry paid without a pay_ id is OFFLINE');
  perform test.ok(test.chan('member@x.in') = 'OFFLINE', 'backfill: a member of an offline group is OFFLINE');
  perform test.ok(test.chan('pending@x.in') = 'WEBSITE', 'backfill: an unpaid reservation stays WEBSITE');
  perform test.ok(test.chan('gone@x.in') = 'WEBSITE', 'backfill: a cancelled entry stays WEBSITE');
  perform test.ok(test.gchan('CHAN-OFF') = 'OFFLINE', 'backfill: a group paid outside Razorpay is OFFLINE');
  perform test.ok(test.gchan('CHAN-WEB') = 'WEBSITE', 'backfill: a group paid through Razorpay is WEBSITE');
end $$;

-- An organiser corrects a tag; re-running the migration must not undo it.
update public.registrations set entry_channel = 'WEBSITE' where email = 'hand@x.in';

\ir ../migrations/0036_entry_channel.sql

do $$
begin
  perform test.ok(test.chan('hand@x.in') = 'WEBSITE', 're-run: a tag an organiser changed is kept');
end $$;

-- ── 2. The automatic tag ────────────────────────────────────────────────────

insert into public.registrations
  (first_name, last_name, email, category, payment_status, price, event_id) values
  ('Toggle', 'Paid',    'toggle@x.in',  '10K', 'PENDING', 1000, 'chan-2026'),
  ('Online', 'Settled', 'online@x.in',  '10K', 'PENDING', 1000, 'chan-2026'),
  ('Fixed',  'ByHand',  'fixed@x.in',   '10K', 'PENDING', 1000, 'chan-2026'),
  ('Lapsed', 'Return',  'lapsed@x.in',  '5K',  'CANCELLED', 500, 'chan-2026');

-- The admin panel's Mark Paid / status toggle: only payment_status changes.
update public.registrations set payment_status = 'PAID' where email = 'toggle@x.in';
-- What _settle_registration() does when Razorpay confirms.
update public.registrations set payment_status = 'PAID', payment_ref = 'pay_ONLINE1' where email = 'online@x.in';
-- Marked paid by hand (-> OFFLINE), then corrected in Edit Registration,
-- which resends the unchanged status with the new Source.
update public.registrations set payment_status = 'PAID' where email = 'fixed@x.in';
update public.registrations set payment_status = 'PAID', entry_channel = 'WEBSITE' where email = 'fixed@x.in';
-- An update that changes the tag itself, together with the status, is kept.
update public.registrations set entry_channel = 'OFFLINE' where email = 'pending@x.in';
update public.registrations set payment_status = 'PAID', entry_channel = 'WEBSITE' where email = 'pending@x.in';
-- A cancelled entry reinstated by hand.
update public.registrations set payment_status = 'PAID' where email = 'lapsed@x.in';

-- Inserted already PAID: by an organiser (fee, no id), and by a free code.
insert into public.registrations
  (first_name, last_name, email, category, payment_status, price, event_id) values
  ('Added', 'Offline', 'added@x.in', '10K', 'PAID', 1000, 'chan-2026'),
  ('Zero',  'Fee',     'zero@x.in',  '10K', 'PAID',    0, 'chan-2026');

-- A Razorpay entry toggled away and back keeps its tag.
update public.registrations set payment_status = 'PENDING' where email = 'razor@x.in';
update public.registrations set payment_status = 'PAID' where email = 'razor@x.in';

do $$
begin
  perform test.ok(test.chan('toggle@x.in') = 'OFFLINE', 'trigger: Mark Paid on a fee-bearing entry tags it OFFLINE');
  perform test.ok(test.chan('online@x.in') = 'WEBSITE', 'trigger: a Razorpay settlement (pay_ id) stays WEBSITE');
  perform test.ok(test.chan('fixed@x.in') = 'WEBSITE', 'trigger: a correction after Mark Paid is kept');
  perform test.ok(test.chan('pending@x.in') = 'WEBSITE', 'trigger: a tag changed in the same update as the status is kept');
  perform test.ok(test.chan('lapsed@x.in') = 'OFFLINE', 'trigger: a cancelled entry reinstated by hand is OFFLINE');
  perform test.ok(test.chan('added@x.in') = 'OFFLINE', 'trigger: an entry inserted PAID with a fee and no pay_ id is OFFLINE');
  perform test.ok(test.chan('zero@x.in') = 'WEBSITE', 'trigger: a free entry inserted PAID stays WEBSITE');
  perform test.ok(test.chan('razor@x.in') = 'WEBSITE', 'trigger: a Razorpay entry toggled PENDING and back stays WEBSITE');
end $$;

-- Groups: Mark Paid in Admin -> Groups updates the group, then its members.
insert into public.registration_groups
  (group_code, event_id, captain_first_name, captain_email, payment_status, total) values
  ('CHAN-HAND', 'chan-2026', 'Neha', 'neha@club.in', 'PENDING', 1500),
  ('CHAN-RZP',  'chan-2026', 'Om',   'om@club.in',   'PENDING', 1500);

insert into public.registrations
  (first_name, last_name, email, category, payment_status, price, event_id, group_id)
select v.f, v.l, v.e, '5K', 'PENDING', 750, 'chan-2026', g.id
  from (values ('Neha', 'One', 'neha1@x.in', 'CHAN-HAND'),
               ('Neha', 'Two', 'neha2@x.in', 'CHAN-HAND'),
               ('Om',   'One', 'om1@x.in',   'CHAN-RZP'),
               ('Om',   'Two', 'om2@x.in',   'CHAN-RZP')) v(f, l, e, code)
  join public.registration_groups g on g.group_code = v.code;

update public.registration_groups set payment_status = 'PAID' where group_code = 'CHAN-HAND';
update public.registrations set payment_status = 'PAID'
 where group_id = (select id from public.registration_groups where group_code = 'CHAN-HAND');

select public._settle_group((select id from public.registration_groups where group_code = 'CHAN-RZP'), 'pay_GROUPRZP');

do $$
begin
  perform test.ok(test.gchan('CHAN-HAND') = 'OFFLINE', 'group: Mark Paid tags the group OFFLINE');
  perform test.ok(test.chan('neha1@x.in') = 'OFFLINE' and test.chan('neha2@x.in') = 'OFFLINE',
    'group: Mark Paid tags its members OFFLINE');
  perform test.ok(test.gchan('CHAN-RZP') = 'WEBSITE', 'group: _settle_group() with a pay_ id stays WEBSITE');
  perform test.ok(test.chan('om1@x.in') = 'WEBSITE' and test.chan('om2@x.in') = 'WEBSITE',
    'group: members settled by Razorpay stay WEBSITE');
end $$;

-- Only the two values.
do $$
begin
  begin
    update public.registrations set entry_channel = 'CASH' where email = 'zero@x.in';
    perform test.ok(false, 'constraint: an unknown channel is refused');
  exception when check_violation then
    perform test.ok(true, 'constraint: an unknown channel is refused');
  end;
end $$;

-- ── 3. Admin -> Groups ─────────────────────────────────────────────────────

begin;
set local role authenticated;
do $$
declare
  v text;
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000a');
  select entry_channel into v from public.get_registration_groups('chan-2026') where group_code = 'CHAN-OFF';
  perform test.ok(v = 'OFFLINE', 'get_registration_groups: an admin sees the tag');

  perform test.act_as('00000000-0000-0000-0000-00000000000d');
  perform test.ok((select count(*) from public.get_registration_groups('chan-2026')) = 0,
    'get_registration_groups: a signed-in non-admin still sees nothing');
end $$;
rollback;

do $$
begin
  perform test.ok(not has_function_privilege('anon', 'public.get_registration_groups(text)', 'execute'),
    'get_registration_groups: anon cannot call it');
  perform test.ok(not has_function_privilege('authenticated', 'public._tag_offline_payment()', 'execute'),
    '_tag_offline_payment: not callable by the API roles');
end $$;

-- ── Cleanup ────────────────────────────────────────────────────────────────

set session_replication_role = replica;
delete from public.email_messages where event_id = 'chan-2026';
delete from public.registrations where event_id = 'chan-2026';
delete from public.registration_groups where event_id = 'chan-2026';
delete from public.event_categories where event_id = 'chan-2026';
delete from public.events where id = 'chan-2026';
set session_replication_role = origin;

\ir cleanup.sql
