-- Tests for 0033_fast_registration_log.sql: admin_registration_log() matches
-- every log row in one pass, with 0030's rules, and stays fast at scale.
-- 0028, 0029 and 0030's own Activity tests also run against this version.

\set ON_ERROR_STOP 1

\ir helpers.sql

set session_replication_role = replica;

insert into public.events (id, name) values
  ('fast-2026', 'Fast Log Run'),
  ('bulk-2026', 'Bulk Log Run');

insert into public.registrations (first_name, last_name, email, phone, category, payment_status, event_id) values
  ('Ravi', 'Kale',  'ravi@a.in',       '9811111111', '10K', 'PAID',      'fast-2026'),
  ('Ravi', 'Kale',  'ravi.other@a.in', '9822222222', '10K', 'PAID',      'fast-2026'),  -- same runner, 2nd entry
  ('Om',   'Patil', 'om@x.in',         '9844444444', '10K', 'PAID',      'fast-2026'),
  ('Gita', 'Rao',   'gita@x.in',       '9855555555', '10K', 'CANCELLED', 'fast-2026');

insert into public.registration_groups
  (group_code, event_id, captain_first_name, captain_last_name, captain_email, captain_phone, payment_status) values
  ('FAST-G1', 'fast-2026', 'Neha', 'Joshi', 'neha@club.in',     '9833333333', 'PAID'),
  ('FAST-G2', 'fast-2026', 'Om',   'Patil', 'om.captain@x.in',  '9844444444', 'PAID');

-- 600 entries and 1,500 log rows: runners 1-600 got in, 601-1500 never did.
insert into public.registrations (first_name, last_name, email, phone, category, payment_status, event_id)
select 'Runner', i::text, 'r' || i || '@bulk.in', '98' || lpad(i::text, 8, '0'), '10K', 'PAID', 'bulk-2026'
  from generate_series(1, 600) i;

set session_replication_role = origin;

-- Written directly: log_registration_event() is rate-limited per client.
insert into public.registration_log (event_id, flow, stage, status, first_name, last_name, email, phone) values
  ('fast-2026', 'SOLO', 'SUBMIT', 'FAILED', 'Ravi', 'Kale',  'ravi@a.in',     '9822222222'),       -- 1: email beats phone
  ('fast-2026', 'SOLO', 'SUBMIT', 'FAILED', 'Neha', 'Joshi', 'neha@club.in',  null),               -- 2: captain only
  ('fast-2026', 'SOLO', 'SUBMIT', 'FAILED', 'Om',   'Patil', 'nomatch@x.in',  '+91 98444 44444'),  -- 3: entry beats captain
  ('fast-2026', 'SOLO', 'SUBMIT', 'FAILED', 'Gita', 'Rao',   'gita@x.in',     '9855555555'),       -- 4: cancelled only
  ('fast-2026', 'SOLO', 'SUBMIT', 'FAILED', 'Sita', 'Kale',  'ravi@a.in',     null),               -- 5: other runner, same email
  ('fast-2026', 'SOLO', 'DETAILS', 'INFO',  null,   null,    'unknown@x.in',  '09811111111');      -- 6: no name, phone only

insert into public.registration_log (event_id, flow, stage, status, first_name, last_name, email)
select 'bulk-2026', 'SOLO', 'SUBMIT', 'FAILED', 'Runner', j::text, 'r' || j || '@bulk.in'
  from generate_series(1, 1500) j;

begin;
set local role authenticated;
do $$
declare
  res  jsonb;
  rows jsonb;
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000a');
  res := public.admin_registration_log('fast-2026');
  select jsonb_object_agg(coalesce(r->>'first_name', '-') || ' ' || coalesce(r->>'email', ''), r)
    into rows from jsonb_array_elements(res->'rows') r;

  perform test.ok(rows->'Ravi ravi@a.in'->>'live_entry_email' = 'ravi@a.in',
    'match: an email match is preferred over a phone match');
  perform test.ok(rows->'Neha neha@club.in'->>'live_entry_email' = 'neha@club.in',
    'match: a group captain counts as having an entry');
  perform test.ok(rows->'Om nomatch@x.in'->>'live_entry_email' = 'om@x.in',
    'match: a registration is preferred over a group captain');
  perform test.ok(not (rows->'Gita gita@x.in'->>'has_live_entry')::boolean,
    'match: a cancelled entry does not count');
  perform test.ok(not (rows->'Sita ravi@a.in'->>'has_live_entry')::boolean,
    'match: another runner on the same email is not matched');
  perform test.ok(rows->'- unknown@x.in'->>'live_entry_email' = 'ravi@a.in',
    'match: a row with no name matches by phone alone');
  perform test.ok((res->>'total')::integer = 6
                  and (res->'summary'->>'failed')::integer = 5
                  and (res->'summary'->>'stuck')::integer = 2,
    'summary: totals, and stuck = Gita and Sita');
  perform test.ok(not (rows->'Ravi ravi@a.in' ? 'nk') and not (rows->'Ravi ravi@a.in' ? 'live_email'),
    'rows carry the log columns plus has_live_entry / live_entry_email only');

  res := public.admin_registration_log('fast-2026', p_stuck_only => true);
  perform test.ok((res->>'total')::integer = 2, 'needs follow-up: Gita and Sita only');
end $$;
rollback;

begin;
set local role authenticated;
do $$
declare
  res  jsonb;
  t0   timestamptz;
  secs numeric;
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000a');
  t0 := clock_timestamp();
  res := public.admin_registration_log('bulk-2026');
  secs := extract(epoch from clock_timestamp() - t0);

  perform test.ok((res->>'total')::integer = 1500 and (res->'summary'->>'stuck')::integer = 900,
    'scale: 1,500 log rows, 900 stuck');
  -- 0030's version did this one row at a time; at 682 rows it took 10.5 s on
  -- production against an 8 s limit. One pass should be well under a second.
  perform test.ok(secs < 3, format('scale: 1,500 log rows x 600 entries in %s s (limit 3 s)', round(secs, 2)));

  res := public.admin_registration_log('bulk-2026', p_stuck_only => true, p_limit => 500, p_offset => 800);
  perform test.ok(jsonb_array_length(res->'rows') = 100
                  and not exists (select 1 from jsonb_array_elements(res->'rows') r
                                   where (r->>'last_name')::int <= 600),
    'scale: the stuck list pages, and never includes a runner who got in');
end $$;
rollback;

set session_replication_role = replica;
delete from public.registration_log    where event_id in ('fast-2026', 'bulk-2026');
delete from public.registrations       where event_id in ('fast-2026', 'bulk-2026');
delete from public.registration_groups where event_id in ('fast-2026', 'bulk-2026');
delete from public.events              where id       in ('fast-2026', 'bulk-2026');
set session_replication_role = origin;

\ir cleanup.sql
