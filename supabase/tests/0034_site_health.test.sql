-- Tests for 0034_site_health.sql: Activity's entry status, the visitors' error
-- log, the health checks' alert rules, the watchdog without pg_net, and who
-- may call what.

\set ON_ERROR_STOP 1

\ir helpers.sql

set session_replication_role = replica;

insert into public.events (id, name, date) values
  ('heal-2026', 'Health Run', current_date + 14);

insert into public.event_categories (event_id, name, distance, price, bib_start, bib_end) values
  ('heal-2026', '10K', '10 km', 800, 10001, 10999),
  ('heal-2026', '21K', '21 km', 1200, 21001, 21999);

insert into public.event_schedule (event_id, time, title)
select 'heal-2026', '06:00 AM', 'Flag-off'
 where exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'event_schedule');

insert into public.registrations
  (first_name, last_name, email, phone, category, payment_status, payment_due_at, bib, event_id) values
  ('Asha', 'Rane', 'asha@x.in',  '9811100001', '10K', 'PENDING', now() + interval '20 minutes', null,    'heal-2026'),
  ('Bala', 'Iyer', 'bala@x.in',  '9811100002', '10K', 'PENDING', now() + interval '25 minutes', null,    'heal-2026'),
  ('Bala', 'Iyer', 'bala2@x.in', '9811100002', '21K', 'PAID',    null,                          '21007', 'heal-2026'),
  ('Chet', 'Das',  'chet@x.in',  '9811100003', '10K', 'CANCELLED', null,                        null,    'heal-2026');

set session_replication_role = origin;

insert into public.registration_log (event_id, flow, stage, status, code, first_name, last_name, email, phone) values
  ('heal-2026', 'SOLO', 'SUBMIT', 'FAILED', 'UNKNOWN', 'Asha', 'Rane', 'asha@x.in', '9811100001'),
  ('heal-2026', 'SOLO', 'SUBMIT', 'FAILED', 'UNKNOWN', 'Bala', 'Iyer', 'bala@x.in', '9811100002'),
  ('heal-2026', 'SOLO', 'SUBMIT', 'FAILED', 'UNKNOWN', 'Chet', 'Das',  'chet@x.in', '9811100003');

-- ── 1. Activity: what the matched entry is ─────────────────────────────────
begin;
set local role authenticated;
do $$
declare
  res  jsonb;
  rows jsonb;
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000a');
  res := public.admin_registration_log('heal-2026');
  select jsonb_object_agg(r->>'email', r) into rows from jsonb_array_elements(res->'rows') r;

  perform test.ok(rows->'asha@x.in'->>'live_entry_status' = 'PENDING'
                  and (rows->'asha@x.in'->>'live_entry_due_at') is not null
                  and (rows->'asha@x.in'->>'has_live_entry')::boolean,
    'activity: an unpaid reservation shows as PENDING with its deadline');
  perform test.ok(rows->'bala@x.in'->>'live_entry_status' = 'PAID'
                  and rows->'bala@x.in'->>'live_entry_email' = 'bala2@x.in'
                  and rows->'bala@x.in'->>'live_entry_bib' = '21007',
    'activity: a paid entry (matched by phone) beats an unpaid one on the same email');
  perform test.ok(not (rows->'chet@x.in'->>'has_live_entry')::boolean
                  and rows->'chet@x.in'->>'live_entry_status' is null,
    'activity: a cancelled entry is still no entry');
  perform test.ok((res->'summary'->>'stuck')::integer = 1,
    'activity: only Chet needs follow-up (the summary rules are unchanged)');
end $$;
rollback;

-- ── 2. Visitors' errors ─────────────────────────────────────────────────────
begin;
set local role anon;
do $$
declare
  denied boolean := false;
begin
  perform test.act_as(null);
  perform test.ok(public.log_site_error(jsonb_build_object(
      'kind', 'js', 'message', 'TypeError: x is undefined at line 12', 'client_id', 'browser-1',
      'source', 'https://www.example.in/assets/index-AbCd1234.js:10:5', 'page', '/register',
      'client_at', now())),
    'errors: anon can report an error');
  perform test.ok(public.log_site_error(jsonb_build_object(
      'kind', 'js', 'message', 'TypeError: x is undefined at line 99', 'client_id', 'browser-1',
      'source', 'https://www.example.in/assets/index-ZzYy9876.js:4:2', 'page', '/register')),
    'errors: the same error again');
  perform test.ok(public.log_site_error(jsonb_build_object(
      'kind', 'js', 'message', 'TypeError: x is undefined at line 7', 'client_id', 'browser-2',
      'source', 'https://www.example.in/assets/index-QqRr5555.js:1:1', 'page', '/')),
    'errors: the same error from another browser');
  perform test.ok(public.log_site_error(jsonb_build_object(
      'kind', 'api', 'message', 'HTTP 402 from /rest/v1/events', 'status_code', 402,
      'client_id', 'browser-3', 'source', '/rest/v1/events')),
    'errors: an API failure');
  perform test.ok(not public.log_site_error(jsonb_build_object('kind', 'bogus', 'message', 'x')),
    'errors: an unknown kind is refused, quietly');
  perform test.ok(not public.log_site_error(jsonb_build_object('kind', 'js')),
    'errors: a report without a message is refused');
  perform test.ok(not public.log_site_error('"not an object"'::jsonb),
    'errors: a non-object is refused, without raising');

  begin
    perform count(*) from public.site_errors;
  exception when insufficient_privilege then
    denied := true;
  end;
  perform test.ok(denied, 'errors: anon cannot read the table');

  denied := false;
  begin
    perform public.admin_site_errors(24, 50);
  exception when insufficient_privilege then
    denied := true;
  end;
  perform test.ok(denied, 'errors: anon cannot call admin_site_errors');
end $$;

reset role;
do $$
begin
  perform test.ok((select count(*) from public.site_errors where kind = 'js') = 2
                  and (select sum(occurrences) from public.site_errors where kind = 'js') = 3,
    'errors: a repeat from the same browser bumps the count, another browser gets its own row');
  perform test.ok((select count(distinct fingerprint) from public.site_errors where kind = 'js') = 1,
    'errors: line numbers and bundle hashes do not split one error into many');
end $$;

set local role authenticated;
do $$
declare
  res jsonb;
  g   jsonb;
  denied boolean := false;
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000b');   -- a stats viewer
  begin
    perform public.admin_site_errors(24, 50);
  exception when insufficient_privilege then
    denied := true;
  end;
  perform test.ok(denied, 'errors: a stats viewer cannot read them');

  perform test.act_as('00000000-0000-0000-0000-00000000000a');
  res := public.admin_site_errors(24, 50);
  select x into g from jsonb_array_elements(res->'groups') x where x->>'kind' = 'js';
  perform test.ok(jsonb_array_length(res->'groups') = 2
                  and (g->>'occurrences')::integer = 3 and (g->>'visitors')::integer = 2
                  and g->'pages' @> '["/register", "/"]'::jsonb,
    'errors: admins see one entry per error with counts, visitors and pages');
end $$;
rollback;

-- ── 3. Alert rules ──────────────────────────────────────────────────────────
begin;
do $$
declare
  r   jsonb;
  ids text;
  ck  jsonb := '[
    {"id": "t.now",     "stage": "Payment", "label": "Now",     "status": "fail", "notify": "now", "detail": "broken"},
    {"id": "t.confirm", "stage": "Website", "label": "Confirm", "status": "fail", "detail": "slow"},
    {"id": "t.ok",      "stage": "Emails",  "label": "Fine",    "status": "ok"}
  ]';
begin
  r := public.record_health_run('test', now(), ck);
  select string_agg(x->>'id', ',' order by x->>'id') into ids from jsonb_array_elements(r->'problems') x;
  perform test.ok(ids = 't.now', 'alerts: a notify-now failure is emailed on the first run, others wait');
  perform test.ok(jsonb_array_length(r->'failing') = 2 and (r->'counts'->>'fail')::integer = 2,
    'alerts: the run reports what is failing and the counts');

  r := public.record_health_run('test', now(), ck);
  select string_agg(x->>'id', ',' order by x->>'id') into ids from jsonb_array_elements(r->'problems') x;
  perform test.ok(ids = 't.confirm', 'alerts: a second failure in a row is emailed; the first is not repeated');

  update public.health_state set last_alert_at = now() - interval '61 minutes' where check_id = 't.now';
  r := public.record_health_run('test', now(), ck);
  perform test.ok(jsonb_array_length(r->'problems') = 0
                  and r->'reminders'->0->>'id' = 't.now' and jsonb_array_length(r->'reminders') = 1,
    'alerts: a failure still open an hour later is repeated as a reminder');

  ck := jsonb_set(ck, '{0,status}', '"ok"');
  r := public.record_health_run('test', now(), ck);
  perform test.ok(jsonb_array_length(r->'recovered') = 0, 'alerts: one good run is not yet an all-clear');
  r := public.record_health_run('test', now(), ck);
  perform test.ok(r->'recovered'->0->>'id' = 't.now' and r->'recovered'->0->>'was' = 'fail'
                  and r->'recovered'->0->>'previous_detail' = 'broken',
    'alerts: two good runs in a row send the all-clear, with what was wrong');

  -- t.confirm flaps: fail (emailed above) -> ok -> fail, fail. Two failures
  -- in a row would be emailed if it were new; it is not.
  ck := jsonb_set(ck, '{1,status}', '"ok"');
  r := public.record_health_run('test', now(), ck);
  ck := jsonb_set(ck, '{1,status}', '"fail"');
  r := public.record_health_run('test', now(), ck);
  r := public.record_health_run('test', now(), ck);
  perform test.ok(not exists (select 1 from jsonb_array_elements(r->'problems') x where x->>'id' = 't.confirm'),
    'alerts: a check that flaps is not emailed again');

  -- Paused: recorded, not emailed, and still emailed once the pause ends.
  update public.health_settings set muted_until = now() + interval '1 hour' where id = 1;
  r := public.record_health_run('test', now(),
         '[{"id": "t.muted", "stage": "Website", "label": "Muted", "status": "fail", "notify": "now"}]');
  perform test.ok((r->>'muted')::boolean and jsonb_array_length(r->'problems') = 0,
    'alerts: nothing is emailed while paused');
  update public.health_settings set muted_until = null where id = 1;
  r := public.record_health_run('test', now(),
         '[{"id": "t.muted", "stage": "Website", "label": "Muted", "status": "fail", "notify": "now"}]');
  perform test.ok(r->'problems'->0->>'id' = 't.muted', 'alerts: a problem still open after the pause is emailed');

  perform test.ok(r->'recipients' = '["admin@test.local"]'::jsonb,
    'alerts: with no alert emails set, every admin gets them');
  update public.health_settings set alert_emails = array['ops@test.local'] where id = 1;
  perform test.ok(public._health_recipients() = array['ops@test.local'], 'alerts: the alert emails, when set');

  perform test.ok((select count(*) from public.health_runs where source = 'test') = 10
                  and (select count(*) from public.health_checks) >= 20,
    'alerts: every run and every check is stored');
end $$;
rollback;

-- ── 4. The database's own checks ────────────────────────────────────────────
begin;
do $$
declare
  res jsonb;
  c   jsonb;
begin
  -- is_current is a dashboard column on production; add it here.
  alter table public.events add column if not exists is_current boolean not null default false;

  res := public.health_db_checks();
  select x into c from jsonb_array_elements(res) x where x->>'id' = 'race.event';
  perform test.ok(c->>'status' = 'fail', 'db checks: no current event is a failure');

  update public.events set is_current = (id = 'heal-2026');

  set session_replication_role = replica;
  insert into public.registrations (first_name, last_name, email, category, payment_status, payment_due_at, event_id)
  values ('Late', 'Hold', 'late@x.in', '10K', 'PENDING', now() - interval '1 hour', 'heal-2026');
  set session_replication_role = origin;

  delete from public.registration_log where event_id = 'heal-2026';   -- section 1's rows
  insert into public.registration_log (event_id, flow, stage, status, code, first_name, last_name, email, phone, error_message, client_at)
  values
    ('heal-2026', 'SOLO', 'SUBMIT', 'FAILED', 'UNKNOWN', 'Dev', 'One', 'd1@x.in', '9800000001', 'permission denied', now()),
    ('heal-2026', 'SOLO', 'SUBMIT', 'FAILED', 'UNKNOWN', 'Dev', 'Two', 'd2@x.in', '9800000002', 'permission denied', now()),
    -- queued on a phone this morning, arrived now: not news
    ('heal-2026', 'SOLO', 'SUBMIT', 'FAILED', 'UNKNOWN', 'Old', 'News', 'old@x.in', '9800000003', 'restricted', now() - interval '13 hours'),
    -- the runner's own mistake
    ('heal-2026', 'SOLO', 'SUBMIT', 'FAILED', 'ALREADY_REGISTERED', 'Dup', 'Licate', 'dup@x.in', '9800000004', 'ALREADY_REGISTERED', now());

  insert into public.site_errors (kind, message, status_code, fingerprint, client_id, client_at) values
    ('api', 'HTTP 402', 402, 'fp-402', 'b1', now()),
    ('api', 'HTTP 402', 402, 'fp-402', 'b2', now());

  res := public.health_db_checks();
  select jsonb_object_agg(x->>'id', x) into c from jsonb_array_elements(res) x;

  perform test.ok(c->'race.event'->>'status' = 'ok' and c->'race.categories'->>'status' = 'ok',
    'db checks: the current event and its categories');
  perform test.ok(c->'race.registration'->>'status' = 'ok', 'db checks: registration open');
  perform test.ok(c->'pay.holds'->>'status' = 'warn', 'db checks: a reservation an hour past its deadline');
  perform test.ok(c->'attempts.failed'->>'status' = 'fail'
                  and c->'attempts.failed'->>'detail' like '2 people%'
                  and c->'attempts.failed'->>'detail' like '%9800000001%'
                  and c->'attempts.failed'->>'detail' not like '%Old News%'
                  and c->'attempts.failed'->>'detail' not like '%Licate%',
    'db checks: two people failing is a failure, with their phones; late arrivals and own mistakes are left out');
  perform test.ok(c->'visitors.api'->>'status' = 'fail', 'db checks: visitors getting 402 from the database');
  perform test.ok(c->'jobs.cron'->>'status' = 'skip', 'db checks: no pg_cron here, so no job check');
  perform test.ok(not exists (select 1 from jsonb_array_elements(res) x
                               where x->>'status' not in ('ok', 'warn', 'fail', 'skip')
                                  or x->>'stage' is null or x->>'label' is null),
    'db checks: every check has a stage, a label and a known status');

  update public.events set registration_open = false where id = 'heal-2026';
  res := public.health_db_checks();
  select x into c from jsonb_array_elements(res) x where x->>'id' = 'race.registration';
  perform test.ok(c->>'status' = 'warn', 'db checks: registration switched off before its closing date');
end $$;
rollback;

-- ── 5. The watchdog, without pg_net or Vault ────────────────────────────────
begin;
do $$
declare
  v text;
begin
  perform test.ok(public.health_watchdog() = 'not started', 'watchdog: idle until the checks have been called once');

  update public.health_settings set last_invoked_at = now(), alert_from = 'Monitor <m@test.local>' where id = 1;
  insert into public.health_runs (started_at, finished_at, source) values (now(), now(), 'test');
  perform test.ok(public.health_watchdog() = 'ok', 'watchdog: a recent run is fine');

  update public.health_runs set finished_at = now() - interval '20 minutes';
  v := public.health_watchdog();
  perform test.ok(v = 'could not email'
                  and (select watchdog_state from public.health_settings) = 'stale'
                  and exists (select 1 from public.health_alerts where kind = 'watchdog' and not sent),
    'watchdog: no run for 20 minutes is an alert (recorded unsent: no Vault key here)');
  perform test.ok(public.health_watchdog() = 'stale (alerted within the hour)', 'watchdog: one alert an hour');

  insert into public.health_runs (started_at, finished_at, source) values (now(), now(), 'test');
  v := public.health_watchdog();
  perform test.ok((select watchdog_state from public.health_settings) = 'ok'
                  and exists (select 1 from public.health_alerts where kind = 'watchdog_recovered'),
    'watchdog: runs resuming end the alert');

  perform test.ok(public.health_invoke('test') is null, 'invoke: does nothing without pg_net');
end $$;
rollback;

-- ── 6. Admin -> Health ──────────────────────────────────────────────────────
begin;
set local role authenticated;
do $$
declare
  res    jsonb;
  denied boolean := false;
begin
  perform test.act_as('00000000-0000-0000-0000-00000000000b');   -- a stats viewer
  begin
    perform public.admin_health_status();
  exception when insufficient_privilege then
    denied := true;
  end;
  perform test.ok(denied, 'admin: a stats viewer cannot see Health');

  perform test.act_as('00000000-0000-0000-0000-00000000000a');
  res := public.admin_health_status();
  perform test.ok(res ? 'settings' and res ? 'checks' and res ? 'alerts' and res->'settings' ? 'recipients',
    'admin: status has settings, checks and alerts');

  res := public.admin_update_health_settings(array[' Ops@Test.Local ', 'ops@test.local', 'second@test.local']);
  perform test.ok(res->'alert_emails' = '["ops@test.local", "second@test.local"]'::jsonb,
    'admin: alert emails are trimmed, lower-cased and de-duplicated');

  denied := false;
  begin
    perform public.admin_update_health_settings(array['not-an-email']);
  exception when invalid_parameter_value then
    denied := true;
  end;
  perform test.ok(denied, 'admin: an invalid address is refused');

  res := public.admin_update_health_settings(p_muted_until => now() + interval '30 days');
  perform test.ok((res->>'muted_until')::timestamptz <= now() + interval '7 days',
    'admin: alerts pause for seven days at most');
  res := public.admin_update_health_settings(p_unmute => true);
  perform test.ok(res->>'muted_until' is null, 'admin: and resume');

  perform test.ok(public.admin_run_health_check() is null, 'admin: run now does nothing without pg_net');
end $$;
rollback;

-- ── 7. Lockdown ─────────────────────────────────────────────────────────────
do $$
declare
  f text;
  t text;
begin
  foreach f in array array['health_db_checks()', 'record_health_run(text,timestamptz,jsonb)',
                           'health_sync_settings(text,text,text)', 'health_watchdog()', 'health_invoke(text)',
                           'health_record_alert(text,text,text,text[],boolean,text,text)'] loop
    perform test.ok(not has_function_privilege('anon', 'public.' || f, 'execute')
                    and not has_function_privilege('authenticated', 'public.' || f, 'execute')
                    and has_function_privilege('service_role', 'public.' || f, 'execute'),
      format('lockdown: only the service role may call %s', f));
  end loop;
  foreach t in array array['site_errors', 'health_settings', 'health_runs', 'health_checks', 'health_state', 'health_alerts'] loop
    perform test.ok(not has_table_privilege('anon', 'public.' || t, 'select')
                    and not has_table_privilege('authenticated', 'public.' || t, 'select'),
      format('lockdown: nobody reads %s through the API', t));
  end loop;
  perform test.ok(has_function_privilege('anon', 'public.log_site_error(jsonb)', 'execute'),
    'lockdown: the public can report errors');
end $$;

set session_replication_role = replica;
delete from public.registration_log where event_id = 'heal-2026';
delete from public.registrations    where event_id = 'heal-2026';
delete from public.event_schedule   where event_id = 'heal-2026';
delete from public.event_categories where event_id = 'heal-2026';
delete from public.events           where id = 'heal-2026';
set session_replication_role = origin;

\ir cleanup.sql
