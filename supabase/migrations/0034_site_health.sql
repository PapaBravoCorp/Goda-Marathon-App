-- 0034_site_health.sql
--
-- Run after 0033. Applied to production on 7 Dec 2026. Safe to re-run.
--
-- Asked for after the 7 Dec outage, when Supabase restricted the project for
-- five hours (4:31-9:39 AM), the site quietly showed an old "Aug 9" template,
-- and failure logs queued on runners' phones arrived in the evening looking
-- like new failures. Three parts:
--
-- 1. Activity says WHAT entry a person has (admin_registration_log).
--    "Has an entry now" was also true for an unpaid reservation, so two people
--    who never paid looked sorted. Each row now also carries
--    live_entry_status (PAID, PENDING ...), live_entry_due_at (when an unpaid
--    reservation lapses) and live_entry_bib. A paid entry is preferred over an
--    unpaid one when a person has both. Matching rules and speed as in 0033.
--
-- 2. site_errors: what goes wrong in visitors' browsers -- crashes, failed
--    API calls (402, 5xx), pages that could not load their data. Written
--    through log_site_error() (public, rate-limited, never raises), grouped for
--    Admin -> Health by admin_site_errors().
--
-- 3. A health check every five minutes on every stage a runner goes through.
--    pg_cron calls health_invoke(), which calls the health-check edge function
--    through pg_net. The function probes the site, the API, photos and course
--    maps, the discount code, both registration forms, the payment functions
--    and Razorpay (including payments Razorpay took that no entry recorded),
--    the email provider and the login service; adds health_db_checks() (what
--    the database can answer itself); and stores the run with
--    record_health_run(), which decides what to email: a problem when it
--    starts, a reminder every hour while a critical one lasts, an all-clear
--    when it ends.
--    health_watchdog() (pg_cron, every five minutes) covers the checks not
--    running at all -- the function unreachable because Supabase restricted the
--    project, as on 7 Dec. It emails straight from the database through Resend
--    with what pg_net saw ("HTTP 402: Service for this project is restricted").
--
-- Access: every new table has RLS on, no policies and no grants. The public
-- gets log_site_error() only. Admins read through admin_health_status() and
-- admin_site_errors(), and run the checks or change the alert emails with
-- admin_run_health_check() / admin_update_health_settings(). The edge function
-- uses the service role for the rest.
--
-- pg_cron, pg_net and Vault exist on Supabase, not in the local test database.
-- Everything that needs them checks first and does nothing without them.
--
-- Rollback: supabase/rollbacks/0034_site_health.down.sql
-- Tests:    supabase/tests/0034_site_health.test.sql

begin;

-- ════════════════════════════════════════════════════════════════════════════
-- 1. Activity: the matched entry's status, deadline and bib
-- ════════════════════════════════════════════════════════════════════════════

create or replace function public.admin_registration_log(
  p_event_id   text,
  p_status     text    default null,
  p_stage      text    default null,
  p_search     text    default null,
  p_stuck_only boolean default false,
  p_limit      integer default 100,
  p_offset     integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_q      text := nullif(lower(btrim(coalesce(p_search, ''))), '');
  v_result jsonb;
begin
  if not public.is_admin() then
    raise exception 'NOT_ADMIN' using errcode = '42501';
  end if;

  -- MATERIALIZED matters (0033): inlined, Postgres would redo the keys for
  -- every pair.
  with live as materialized (
    select lower(r.email)                                     as e,
           public._phone10(r.phone)                           as p10,
           public.runner_name_key(r.first_name, r.last_name)  as nk,
           1                                                  as pref,
           r.payment_status                                   as st,
           r.payment_due_at                                   as due,
           r.bib::text                                        as bib
      from public.registrations r
     where r.event_id = p_event_id
       and r.payment_status is distinct from 'CANCELLED'
    union all
    select lower(g.captain_email),
           public._phone10(g.captain_phone),
           public.runner_name_key(g.captain_first_name, g.captain_last_name),
           2,
           g.payment_status,
           g.payment_due_at,
           null::text
      from public.registration_groups g
     where g.event_id = p_event_id
       and g.payment_status is distinct from 'CANCELLED'
  ),
  keys as materialized (
    select l.id,
           lower(l.email)                                     as e,
           public._phone10(l.phone)                           as p10,
           public.runner_name_key(l.first_name, l.last_name)  as nk
      from public.registration_log l
     where l.event_id = p_event_id
  ),
  -- 0033's rules: same name (any name when the row has none), and same email
  -- or same phone. A paid entry first (0034), then an email match, then a
  -- registration over a group captain.
  matched as materialized (
    select k.id, k.nk,
           m.e   as live_email,
           m.st  as live_status,
           m.due as live_due,
           m.bib as live_bib
      from keys k
      left join lateral (
        select lv.e, lv.st, lv.due, lv.bib
          from live lv
         where (k.nk = '' or lv.nk = k.nk)
           and (lv.e = k.e or (k.p10 is not null and lv.p10 = k.p10))
         order by (lv.st = 'PAID') desc nulls last,
                  (lv.e = k.e) desc nulls last,
                  lv.pref
         limit 1
      ) m on true
  ),
  logged as (
    select l.*,
           m.live_email is not null as has_live_entry,
           m.live_email             as live_entry_email,
           m.live_status            as live_entry_status,
           m.live_due               as live_entry_due_at,
           m.live_bib               as live_entry_bib
      from public.registration_log l
      join matched m on m.id = l.id
     where l.event_id = p_event_id
       and (p_status is null or l.status = upper(p_status))
       and (p_stage is null or l.stage = upper(p_stage))
       and (v_q is null
            or lower(coalesce(l.email, '')) like '%' || v_q || '%'
            or lower(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')) like '%' || v_q || '%'
            or coalesce(l.phone, '') like '%' || v_q || '%'
            or lower(coalesce(l.code, '')) like '%' || v_q || '%'
            or lower(coalesce(l.client_id, '')) = v_q
            or lower(coalesce(l.error_message, '')) like '%' || v_q || '%')
  ),
  picked as (
    select * from logged
     where not p_stuck_only
    union all
    select * from (
      select distinct on (lower(email), public.runner_name_key(first_name, last_name)) *
        from logged
       where p_stuck_only and status = 'FAILED' and email is not null and not has_live_entry
       order by lower(email), public.runner_name_key(first_name, last_name), created_at desc
    ) s
  )
  select jsonb_build_object(
           'total', (select count(*) from picked),
           'rows',  coalesce((
                      select jsonb_agg(to_jsonb(x) order by x.created_at desc, x.id desc)
                        from (select * from picked
                               order by created_at desc, id desc
                               limit greatest(least(coalesce(p_limit, 100), 500), 1)
                              offset greatest(coalesce(p_offset, 0), 0)) x
                    ), '[]'::jsonb),
           'summary', (
             select jsonb_build_object(
                      'total',      count(*),
                      'failed',     count(*) filter (where l.status = 'FAILED'),
                      'failed_24h', count(*) filter (where l.status = 'FAILED' and l.created_at > now() - interval '24 hours'),
                      'ok_24h',     count(*) filter (where l.status = 'OK' and l.stage = 'SUBMIT' and l.created_at > now() - interval '24 hours'),
                      'stuck',      count(distinct lower(l.email) || ' ' || m.nk)
                                      filter (where l.status = 'FAILED' and l.email is not null and m.live_email is null)
                    )
               from public.registration_log l
               join matched m on m.id = l.id
              where l.event_id = p_event_id)
         )
    into v_result;

  return v_result;
end $$;

comment on function public.admin_registration_log(text, text, text, text, boolean, integer, integer) is
  'Admin only. Pages through registration_log for an event, newest first. Each row carries has_live_entry / live_entry_email (the person holds a live entry: same name plus email or phone, 0030) and live_entry_status / live_entry_due_at / live_entry_bib (what that entry is: PAID, or PENDING with its deadline; a paid entry is preferred, 0034). p_stuck_only: the latest failure of each person (email + name) who still has none. Also returns summary counts. One pass (0033).';

revoke all on function public.admin_registration_log(text, text, text, text, boolean, integer, integer) from public, anon;
grant execute on function public.admin_registration_log(text, text, text, text, boolean, integer, integer) to authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- 2. Visitors' errors
-- ════════════════════════════════════════════════════════════════════════════

create table if not exists public.site_errors (
  id           bigint generated always as identity primary key,
  created_at   timestamptz not null default now(),   -- when the report arrived
  last_seen_at timestamptz not null default now(),   -- the latest repeat
  occurrences  integer not null default 1,
  client_at    timestamptz,                          -- when it happened, by the browser's clock
  kind         text not null
               check (kind in ('js', 'promise', 'react', 'api', 'network', 'resource', 'data', 'chunk')),
  message      text not null,
  stack        text,
  source       text,                                 -- file:line, or the API path
  page         text,
  release      text,                                 -- the deployed commit
  status_code  integer,                              -- api: the HTTP status
  fingerprint  text not null,                        -- same error = same fingerprint
  client_id    text,                                 -- the random id 0028 keeps per browser
  user_agent   text,
  context      jsonb
);

comment on table public.site_errors is
  'Errors from visitors'' browsers: crashes, failed API calls, pages that could not load their data (0034). One row per browser per error per ten minutes; repeats bump occurrences. Written through log_site_error(), read through admin_site_errors(). No API access to the table itself.';

create index if not exists site_errors_created_idx     on public.site_errors (created_at);
create index if not exists site_errors_seen_idx        on public.site_errors (last_seen_at desc);
create index if not exists site_errors_fingerprint_idx on public.site_errors (fingerprint, last_seen_at desc);
create index if not exists site_errors_client_idx      on public.site_errors (client_id, created_at);

alter table public.site_errors enable row level security;
revoke all on public.site_errors from anon, authenticated;

-- The same error from every browser and every deploy gets one fingerprint:
-- numbers and ids in the message are blanked, the line number and the hash in
-- a bundle's file name (index-Ab12Cd.js) are dropped.
create or replace function public._site_error_fingerprint(p_kind text, p_message text, p_source text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select md5(
    coalesce(p_kind, '') || '|' ||
    regexp_replace(
      regexp_replace(lower(coalesce(p_message, '')),
                     '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '<id>', 'g'),
      '[0-9]+', '#', 'g') || '|' ||
    regexp_replace(
      regexp_replace(coalesce(p_source, ''), '(:[0-9]+)+$', ''),
      '-[A-Za-z0-9_-]{6,}\.(js|css)', '-*.\1', 'g')
  )
$$;

create or replace function public.log_site_error(p jsonb)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_kind      text := lower(coalesce(p->>'kind', ''));
  v_message   text := left(nullif(btrim(p->>'message'), ''), 500);
  v_source    text := left(nullif(btrim(p->>'source'), ''), 300);
  v_client    text := left(nullif(btrim(p->>'client_id'), ''), 64);
  v_ctx       jsonb := p->'context';
  v_fp        text;
  v_id        bigint;
  v_client_at timestamptz;
begin
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 20000 then
    return false;
  end if;
  if v_kind not in ('js', 'promise', 'react', 'api', 'network', 'resource', 'data', 'chunk')
     or v_message is null then
    return false;
  end if;

  -- Flood limits, as in 0028: they only stop a script or a runaway loop.
  -- Overall 300 new rows a minute; per browser 40 in ten minutes. Repeats of
  -- one error only bump its count and are not limited.
  if (select count(*) from public.site_errors
       where created_at > now() - interval '1 minute') >= 300 then
    return false;
  end if;
  if v_client is not null and (select count(*) from public.site_errors
       where client_id = v_client and created_at > now() - interval '10 minutes') >= 40 then
    return false;
  end if;

  if v_ctx is not null and (jsonb_typeof(v_ctx) <> 'object' or length(v_ctx::text) > 4000) then
    v_ctx := null;
  end if;

  begin
    v_client_at := (p->>'client_at')::timestamptz;
    if v_client_at < now() - interval '7 days' or v_client_at > now() + interval '1 day' then
      v_client_at := null;
    end if;
  exception when others then
    v_client_at := null;
  end;

  v_fp := public._site_error_fingerprint(v_kind, v_message, v_source);

  update public.site_errors
     set occurrences = least(occurrences + 1, 1000000),
         last_seen_at = now()
   where id = (select s.id from public.site_errors s
                where s.fingerprint = v_fp
                  and s.client_id is not distinct from v_client
                  and s.last_seen_at > now() - interval '10 minutes'
                order by s.id desc
                limit 1)
  returning id into v_id;

  if v_id is null then
    insert into public.site_errors (
      client_at, kind, message, stack, source, page, release, status_code,
      fingerprint, client_id, user_agent, context
    ) values (
      v_client_at, v_kind, v_message,
      left(nullif(p->>'stack', ''), 4000),
      v_source,
      left(nullif(btrim(p->>'page'), ''), 200),
      left(nullif(btrim(p->>'release'), ''), 40),
      case when (p->>'status_code') ~ '^[0-9]{1,3}$' then (p->>'status_code')::integer end,
      v_fp, v_client,
      left(nullif(p->>'user_agent', ''), 400),
      v_ctx
    );
  end if;

  -- Housekeeping, now and then: 60 days is plenty.
  if random() < 0.01 then
    delete from public.site_errors where last_seen_at < now() - interval '60 days';
  end if;

  return true;
exception when others then
  -- Reporting an error must never cause one.
  raise warning 'log_site_error: %', sqlerrm;
  return false;
end $$;

comment on function public.log_site_error(jsonb) is
  'Public. Records one error from a visitor''s browser (kind js | promise | react | api | network | resource | data | chunk). Caps sizes, merges repeats from the same browser within ten minutes, rate-limits, never raises (0034).';

revoke all on function public.log_site_error(jsonb) from public;
grant execute on function public.log_site_error(jsonb) to anon, authenticated;

create or replace function public.admin_site_errors(p_hours integer default 24, p_limit integer default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_since timestamptz := now() - make_interval(hours => greatest(least(coalesce(p_hours, 24), 24 * 60), 1));
begin
  if not public.is_admin() then
    raise exception 'NOT_ADMIN' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'since',    v_since,
    'total',    (select coalesce(sum(occurrences), 0) from public.site_errors where last_seen_at > v_since),
    'visitors', (select count(distinct coalesce(client_id, id::text)) from public.site_errors where last_seen_at > v_since),
    'groups',   coalesce((
      select jsonb_agg(to_jsonb(g) order by g.last_seen desc)
        from (
          select s.fingerprint,
                 min(coalesce(s.client_at, s.created_at))           as first_seen,
                 max(s.last_seen_at)                                 as last_seen,
                 sum(s.occurrences)::integer                         as occurrences,
                 count(distinct coalesce(s.client_id, s.id::text))::integer as visitors,
                 (array_agg(s.kind        order by s.last_seen_at desc))[1] as kind,
                 (array_agg(s.message     order by s.last_seen_at desc))[1] as message,
                 (array_agg(s.stack       order by s.last_seen_at desc))[1] as stack,
                 (array_agg(s.source      order by s.last_seen_at desc))[1] as source,
                 (array_agg(s.status_code order by s.last_seen_at desc))[1] as status_code,
                 (array_agg(s.user_agent  order by s.last_seen_at desc))[1] as user_agent,
                 (array_agg(s.release     order by s.last_seen_at desc))[1] as release,
                 (array_agg(s.context     order by s.last_seen_at desc))[1] as context,
                 array_agg(distinct s.page) filter (where s.page is not null) as pages,
                 -- Reported much later than it happened: queued in a browser
                 -- that could not reach the site at the time.
                 bool_and(s.client_at is not null and s.created_at - s.client_at > interval '10 minutes') as all_late
            from public.site_errors s
           where s.last_seen_at > v_since
           group by s.fingerprint
           order by max(s.last_seen_at) desc
           limit greatest(least(coalesce(p_limit, 50), 200), 1)
        ) g
    ), '[]'::jsonb)
  );
end $$;

comment on function public.admin_site_errors(integer, integer) is
  'Admin only. Visitors'' errors from the last p_hours, one entry per distinct error (fingerprint) with counts, visitors, pages and the latest message, stack and device (0034).';

revoke all on function public.admin_site_errors(integer, integer) from public, anon;
grant execute on function public.admin_site_errors(integer, integer) to authenticated;


-- ════════════════════════════════════════════════════════════════════════════
-- 3. Health checks
-- ════════════════════════════════════════════════════════════════════════════

-- ── Tables ──────────────────────────────────────────────────────────────────
create table if not exists public.health_settings (
  id                  smallint primary key default 1 check (id = 1),
  enabled             boolean not null default true,
  alert_emails        text[] not null default '{}',   -- empty = every admin
  alert_from          text,                            -- written by the function from MAIL_FROM
  token               text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  function_url        text,                            -- written by the function
  site_url            text not null default 'https://www.godavariexpedition.in',
  muted_until         timestamptz,
  last_invoked_at     timestamptz,
  last_request_id     bigint,                          -- pg_net's id for the latest call
  watchdog_state      text not null default 'ok' check (watchdog_state in ('ok', 'stale')),
  watchdog_alerted_at timestamptz,
  watchdog_note       text,
  updated_at          timestamptz not null default now(),
  updated_by          uuid
);

comment on table public.health_settings is
  'One row. Who gets health alerts (alert_emails; empty = every admin), pause (muted_until), on/off, and the plumbing: the function''s URL and the token pg_net sends it, the latest call, the watchdog''s state (0034).';

insert into public.health_settings (id) values (1) on conflict (id) do nothing;

-- Start where the email dispatcher already is: same project, same functions host.
update public.health_settings h
   set function_url = replace(e.dispatch_url, '/send-emails', '/health-check')
  from public.email_settings e
 where h.id = 1 and e.id = 1 and h.function_url is null and e.dispatch_url is not null;

create table if not exists public.health_runs (
  id          bigint generated always as identity primary key,
  started_at  timestamptz not null default now(),
  finished_at timestamptz not null default now(),
  source      text not null default 'cron',
  duration_ms integer,
  ok_count    integer not null default 0,
  warn_count  integer not null default 0,
  fail_count  integer not null default 0,
  alerted     boolean not null default false
);
create index if not exists health_runs_finished_idx on public.health_runs (finished_at desc);

create table if not exists public.health_checks (
  id         bigint generated always as identity primary key,
  run_id     bigint not null references public.health_runs (id) on delete cascade,
  checked_at timestamptz not null default now(),
  check_id   text not null,
  stage      text not null,
  label      text not null,
  status     text not null check (status in ('ok', 'warn', 'fail', 'skip')),
  detail     text,
  hint       text,
  latency_ms integer,
  data       jsonb
);
create index if not exists health_checks_run_idx   on public.health_checks (run_id);
create index if not exists health_checks_check_idx on public.health_checks (check_id, checked_at desc);

create table if not exists public.health_state (
  check_id        text primary key,
  stage           text not null,
  label           text not null,
  rank            integer not null default 0,
  status          text not null check (status in ('ok', 'warn', 'fail', 'skip')),
  detail          text,
  hint            text,
  latency_ms      integer,
  since           timestamptz not null default now(),   -- in this status since
  last_checked_at timestamptz not null default now(),
  fail_streak     integer not null default 0,           -- consecutive warn/fail runs
  alerted_status  text,                                 -- what was last emailed; null = nothing open
  last_alert_at   timestamptz,
  alert_since     timestamptz,                          -- when the emailed problem started
  alert_detail    text                                  -- what it said, for the all-clear
);

create table if not exists public.health_alerts (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  kind        text not null,       -- problem | recovered | watchdog | watchdog_recovered | test
  subject     text not null,
  body        text,
  recipients  text[],
  sent        boolean not null default false,
  error       text,
  provider_id text
);
create index if not exists health_alerts_created_idx on public.health_alerts (created_at desc);

comment on table public.health_runs   is 'One row per health check run (0034).';
comment on table public.health_checks is 'Every check of every run, kept seven days (0034).';
comment on table public.health_state  is 'The latest result of each check, and what has been emailed about it (0034).';
comment on table public.health_alerts is 'Every health alert email, sent or not, kept 90 days (0034).';

do $$
declare
  t text;
begin
  foreach t in array array['health_settings', 'health_runs', 'health_checks', 'health_state', 'health_alerts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- ── Helpers ─────────────────────────────────────────────────────────────────
-- The order stages are listed in, everywhere: a runner's path through the site.
create or replace function public._health_stage_rank(p_stage text)
returns integer
language sql
immutable
set search_path = public, pg_temp
as $$
  select coalesce(array_position(array[
    'Website', 'Race info', 'Photos & course maps', 'Discount code', 'Registration form',
    'Payment', 'Confirmation', 'Emails', 'Background jobs', 'Visitor errors',
    'Registration attempts', 'Admin login'
  ], p_stage), 99)
$$;

create or replace function public._health_check(
  p_id     text,
  p_stage  text,
  p_label  text,
  p_status text,
  p_detail text,
  p_hint   text  default null,
  p_notify text  default 'confirm',
  p_data   jsonb default null
)
returns jsonb
language sql
immutable
set search_path = public, pg_temp
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'id', p_id, 'stage', p_stage, 'label', p_label, 'status', p_status,
    'detail', p_detail, 'hint', p_hint, 'notify', p_notify, 'data', p_data))
$$;

create or replace function public._health_recipients()
returns text[]
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select nullif(alert_emails, '{}') from public.health_settings where id = 1),
    (select array_agg(distinct email order by email) from public.admin_users where email is not null),
    '{}'::text[])
$$;

create or replace function public._ist(p_at timestamptz)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select case
           when p_at is null then null
           when (p_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date
             then to_char(p_at at time zone 'Asia/Kolkata', 'FMHH12:MI AM')
           else to_char(p_at at time zone 'Asia/Kolkata', 'FMDD Mon, FMHH12:MI AM')
         end
$$;

-- ── What the database can check by itself ───────────────────────────────────
create or replace function public.health_db_checks()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_out     jsonb := '[]'::jsonb;
  v_ev      public.events%rowtype;
  v_today   date := (now() at time zone 'Asia/Kolkata')::date;
  v_hour    integer := extract(hour from now() at time zone 'Asia/Kolkata');
  v_n       integer;
  v_n2      integer;
  v_n3      integer;
  v_amount  numeric;
  v_at      timestamptz;
  v_txt     text;
  v_txt2    text;
  -- Codes the forms log for a runner's own mistake or a race rule. Anything
  -- else that FAILED is the site's problem.
  v_system  text[] := array['UNKNOWN', 'NOT_DEPLOYED', 'CHECKOUT_DID_NOT_START', 'UNVERIFIED',
                            'REFUND_REQUIRED', 'EVENT_NOT_FOUND', 'CATEGORY_NOT_FOUND'];
  v_network text := '(failed to fetch|load failed|networkerror|network request failed|timed? ?out|aborted)';
begin
  -- Dynamic because is_current was added in the dashboard, not by a migration
  -- (0032 has the same note): it does not exist in supabase/tests.
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'events' and column_name = 'is_current') then
    execute 'select * from public.events where is_current order by created_at desc limit 1' into v_ev;
  end if;

  -- ── Race info ──
  if v_ev.id is null then
    v_out := v_out || public._health_check('race.event', 'Race info', 'Current race in the database', 'fail',
      'No event is marked current, so the site has no race date, categories or prices to show.',
      'Mark the 2026 edition as the current event (events.is_current).', 'now');
  elsif v_ev.date is null then
    v_out := v_out || public._health_check('race.event', 'Race info', 'Current race in the database', 'fail',
      'The current event has no race date.', 'Admin -> Settings: set the race date.', 'now');
  else
    v_out := v_out || public._health_check('race.event', 'Race info', 'Current race in the database', 'ok',
      format('%s on %s', v_ev.name, to_char(v_ev.date, 'FMDD Mon YYYY')));

    if v_ev.date < v_today then
      v_out := v_out || public._health_check('race.registration', 'Race info', 'Registration open', 'skip',
        'Race day has passed.');
    elsif v_ev.last_registration_date is not null and v_today > v_ev.last_registration_date then
      v_out := v_out || public._health_check('race.registration', 'Race info', 'Registration open', 'ok',
        format('Closed on %s, as planned.', to_char(v_ev.last_registration_date, 'FMDD Mon')));
    elsif v_ev.registration_open is not true then
      v_out := v_out || public._health_check('race.registration', 'Race info', 'Registration open', 'warn',
        'Registration is switched off, so both forms refuse every entry.',
        'Admin -> Settings: switch registration back on, unless it was closed on purpose.', 'now');
    else
      v_out := v_out || public._health_check('race.registration', 'Race info', 'Registration open', 'ok',
        case when v_ev.last_registration_date is null then 'Open.'
             else format('Open until %s.', to_char(v_ev.last_registration_date, 'FMDD Mon')) end);
    end if;

    select count(*), count(*) filter (where price is null), count(*) filter (where coalesce(status, 'Open') = 'Open')
      into v_n, v_n2, v_n3
      from public.event_categories where event_id = v_ev.id;
    v_out := v_out || case
      when v_n = 0 then public._health_check('race.categories', 'Race info', 'Categories and prices', 'fail',
        'The current event has no categories, so nobody can register.', 'Admin -> Categories.', 'now')
      when v_n2 > 0 then public._health_check('race.categories', 'Race info', 'Categories and prices', 'warn',
        format('%s of %s categories have no price.', v_n2, v_n), 'Admin -> Categories: set a price.')
      else public._health_check('race.categories', 'Race info', 'Categories and prices', 'ok',
        format('%s categories, %s open.', v_n, v_n3))
    end;

    select count(*) into v_n from public.event_schedule where event_id = v_ev.id;
    v_out := v_out || case
      when v_n = 0 then public._health_check('race.schedule', 'Race info', 'Race-day schedule', 'warn',
        'No schedule rows: Event Details shows no timings.', 'Admin -> Schedule.')
      else public._health_check('race.schedule', 'Race info', 'Race-day schedule', 'ok',
        format('%s schedule rows.', v_n))
    end;
  end if;

  -- ── Payment ──
  select count(*) into v_n from (
    select 1 from public.registrations
     where payment_status = 'PENDING' and payment_due_at < now() - interval '15 minutes'
    union all
    select 1 from public.registration_groups
     where payment_status = 'PENDING' and payment_due_at < now() - interval '15 minutes'
  ) x;
  v_out := v_out || case
    when v_n > 0 then public._health_check('pay.holds', 'Payment', 'Unpaid reservations are released', 'warn',
      format('%s unpaid reservations are more than 15 minutes past their deadline and still hold places.', v_n),
      'The expiry job is not running: Supabase -> Integrations -> Cron, job goda-expire-unpaid-holds.')
    else public._health_check('pay.holds', 'Payment', 'Unpaid reservations are released', 'ok',
      'No lapsed reservation is holding a place.')
  end;

  select count(*), coalesce(sum(amount_paise), 0) / 100.0 into v_n, v_amount
    from public.payments where status = 'REFUND_REQUIRED';
  v_out := v_out || case
    when v_n > 0 then public._health_check('pay.refunds', 'Payment', 'Payments waiting for a refund', 'warn',
      format('%s payment(s), Rs %s in all, arrived for entries that could not take them.', v_n, v_amount),
      'Refund them from the Razorpay dashboard; they are listed at the top of Admin -> Registrations.', 'now')
    else public._health_check('pay.refunds', 'Payment', 'Payments waiting for a refund', 'ok', 'None.')
  end;

  select count(distinct coalesce(registration_id, group_id)),
         count(distinct coalesce(registration_id, group_id)) filter (where status in ('PAID', 'REFUNDED', 'REFUND_REQUIRED'))
    into v_n, v_n2
    from public.payments
   where created_at > now() - interval '90 minutes';
  v_out := v_out || case
    when v_hour < 7 or v_hour >= 23 then public._health_check('pay.conversion', 'Payment', 'People who open checkout pay', 'skip',
      'Only checked 7 AM to 11 PM.')
    when v_n >= 5 and v_n2 = 0 then public._health_check('pay.conversion', 'Payment', 'People who open checkout pay', 'warn',
      format('%s people opened the payment window in the last 90 minutes and nobody paid.', v_n),
      'Try a payment yourself. Check the Razorpay dashboard for declines or downtime.')
    else public._health_check('pay.conversion', 'Payment', 'People who open checkout pay', 'ok',
      format('Last 90 minutes: %s opened checkout, %s paid.', v_n, v_n2))
  end;

  -- ── Confirmation ──
  if v_ev.id is not null then
    select count(*) into v_n from public.registrations
     where event_id = v_ev.id and payment_status = 'PAID' and bib is null;
    v_out := v_out || case
      when v_n > 0 then public._health_check('confirm.bibs', 'Confirmation', 'Paid entries have a bib', 'fail',
        format('%s paid entries have no bib number, so their confirmation shows none.', v_n),
        'Admin -> Categories: check each category''s bib series has room.')
      else public._health_check('confirm.bibs', 'Confirmation', 'Paid entries have a bib', 'ok', 'All paid entries have one.')
    end;
  end if;

  select count(*) into v_n
    from public.payments p
    left join public.registrations r on r.id = p.registration_id
    left join public.registration_groups g on g.id = p.group_id
   where p.status = 'PAID'
     and p.paid_at > now() - interval '2 days'
     and coalesce(r.payment_status, g.payment_status) = 'PENDING';
  v_out := v_out || case
    when v_n > 0 then public._health_check('confirm.settled', 'Confirmation', 'Payments mark their entries paid', 'fail',
      format('%s payments are recorded as paid but their entries still say unpaid.', v_n),
      'Admin -> Registrations: mark them paid. Then look at the razorpay-webhook logs.', 'now')
    else public._health_check('confirm.settled', 'Confirmation', 'Payments mark their entries paid', 'ok',
      'Every recorded payment settled its entry.')
  end;

  -- ── Emails ──
  if v_ev.id is not null and v_ev.confirmation_emails_enabled is false then
    v_out := v_out || public._health_check('email.queue', 'Emails', 'Confirmation emails go out', 'skip',
      'Confirmation emails are switched off in Admin -> Settings.');
  else
    select count(*), min(created_at) into v_n, v_at
      from public.email_messages
     where (status = 'QUEUED' and next_attempt_at < now() - interval '10 minutes'
                              and created_at < now() - interval '10 minutes')
        or (status = 'SENDING' and claimed_at < now() - interval '15 minutes');
    select count(*), max(last_error) into v_n2, v_txt
      from public.email_messages
     where status = 'QUEUED' and failures > 0 and created_at < now() - interval '20 minutes';
    v_out := v_out || case
      when v_n > 0 then public._health_check('email.queue', 'Emails', 'Confirmation emails go out', 'fail',
        format('%s emails are overdue (oldest queued %s): the dispatcher is not running.', v_n, public._ist(v_at)),
        'Supabase -> Edge Functions -> send-emails logs, and Cron job goda-email-dispatch. Admin -> Email -> Process queue now.', 'now')
      when v_n2 > 0 then public._health_check('email.queue', 'Emails', 'Confirmation emails go out', 'warn',
        format('%s emails keep failing to send: %s', v_n2, left(coalesce(v_txt, 'no error recorded'), 200)),
        'Check the Resend dashboard (API key, domain, limits).')
      else public._health_check('email.queue', 'Emails', 'Confirmation emails go out', 'ok', 'Nothing stuck in the queue.')
    end;
  end if;

  select count(*) filter (where status = 'FAILED'),
         count(*) filter (where status in ('BOUNCED', 'COMPLAINED', 'SUPPRESSED')),
         max(last_error) filter (where status = 'FAILED')
    into v_n, v_n2, v_txt
    from public.email_messages
   where updated_at > now() - interval '24 hours';
  v_out := v_out || case
    when v_n > 0 then public._health_check('email.failed', 'Emails', 'Emails delivered', 'warn',
      format('%s emails gave up after retries in the last 24 hours: %s', v_n, left(coalesce(v_txt, ''), 200)),
      'Admin -> Email -> delivery log: resend them once the cause is fixed.')
    else public._health_check('email.failed', 'Emails', 'Emails delivered', 'ok',
      case when v_n2 > 0 then format('%s bounced in 24 hours (wrong or full mailboxes).', v_n2)
           else 'No failures in 24 hours.' end)
  end;

  -- ── Background jobs ──
  if to_regclass('cron.job') is not null then
    execute $q$
      select string_agg(x, ', ' order by x)
        from unnest(array['goda-email-dispatch', 'goda-expire-unpaid-holds',
                          'goda-health-check', 'goda-health-watchdog']) x
       where not exists (select 1 from cron.job j where j.jobname = x and j.active)
    $q$ into v_txt;
    execute $q$
      select string_agg(j.jobname || ': ' || left(coalesce(d.return_message, 'failed'), 150), '; ')
        from cron.job j
        join lateral (
          select r.status, r.return_message
            from cron.job_run_details r
           where r.jobid = j.jobid and r.start_time > now() - interval '30 minutes'
           order by r.start_time desc
           limit 1
        ) d on true
       where d.status = 'failed'
    $q$ into v_txt2;
    v_out := v_out || case
      when v_txt is not null then public._health_check('jobs.cron', 'Background jobs', 'Scheduled jobs', 'fail',
        format('Missing or switched off: %s.', v_txt),
        'Re-run the migration that schedules it (0011/0014 for the first two, 0034 for the health jobs).', 'now')
      when v_txt2 is not null then public._health_check('jobs.cron', 'Background jobs', 'Scheduled jobs', 'warn',
        format('Latest run failed - %s', v_txt2), 'Supabase -> Integrations -> Cron -> the job''s history.')
      else public._health_check('jobs.cron', 'Background jobs', 'Scheduled jobs', 'ok',
        'Email dispatch, reservation expiry and the health jobs are scheduled and running.')
    end;
  else
    v_out := v_out || public._health_check('jobs.cron', 'Background jobs', 'Scheduled jobs', 'skip',
      'pg_cron is not installed here.');
  end if;

  -- ── Visitor errors ──
  -- A report that arrived long after it happened (queued in a browser that
  -- could not reach the site) is history, not news: left out here.
  with recent as (
    select s.*
      from public.site_errors s
     where s.last_seen_at > now() - interval '15 minutes'
       and not (s.client_at is not null and s.created_at - s.client_at > interval '10 minutes')
  ),
  fresh as (
    select r.fingerprint,
           count(distinct coalesce(r.client_id, r.id::text)) as visitors,
           sum(r.occurrences) as occurrences,
           (array_agg(r.message order by r.last_seen_at desc))[1] as message,
           (array_agg(r.page order by r.last_seen_at desc))[1] as page
      from recent r
     where r.kind <> 'network'
       and not exists (select 1 from public.site_errors o
                        where o.fingerprint = r.fingerprint and o.created_at < now() - interval '60 minutes')
     group by r.fingerprint
    having count(distinct coalesce(r.client_id, r.id::text)) >= 2 or sum(r.occurrences) >= 3
  )
  select (select count(distinct coalesce(client_id, id::text)) from recent
           where kind = 'api' and (status_code = 402 or status_code >= 500)),
         (select string_agg(distinct coalesce(status_code::text, '?') || ' ' || left(message, 80), '; ')
            from recent where kind = 'api' and (status_code = 402 or status_code >= 500)),
         (select count(distinct coalesce(client_id, id::text)) from recent where kind <> 'network'),
         (select count(distinct coalesce(client_id, id::text)) from recent where kind = 'network'),
         (select string_agg(format('"%s" (%s visitors, %s)', left(message, 100), visitors, coalesce(page, '?')), '; ')
            from (select * from fresh order by visitors desc limit 3) f)
    into v_n, v_txt, v_n2, v_n3, v_txt2;
  v_out := v_out || case
    when v_n >= 2 then public._health_check('visitors.api', 'Visitor errors', 'Visitors reach the database', 'fail',
      format('%s visitors got server errors from the database in 15 minutes: %s', v_n, left(v_txt, 300)),
      'Supabase dashboard: project status, Usage and Billing (a 402 means the plan''s limits).', 'now')
    when v_n2 >= 10 then public._health_check('visitors.api', 'Visitor errors', 'Visitors reach the database', 'fail',
      format('%s visitors hit errors in the last 15 minutes.', v_n2), 'Admin -> Health -> Visitor errors.', 'now')
    when v_n3 >= 5 then public._health_check('visitors.api', 'Visitor errors', 'Visitors reach the database', 'warn',
      format('%s visitors could not reach the server in 15 minutes (network errors).', v_n3),
      'Usually their mobile data; check the other stages before acting.')
    else public._health_check('visitors.api', 'Visitor errors', 'Visitors reach the database', 'ok',
      'No server errors seen by visitors in 15 minutes.')
  end;
  v_out := v_out || case
    when v_txt2 is not null then public._health_check('visitors.new', 'Visitor errors', 'New errors on the site', 'warn',
      format('New in the last hour: %s', left(v_txt2, 600)),
      'Admin -> Health -> Visitor errors has the stack and device.', 'now')
    else public._health_check('visitors.new', 'Visitor errors', 'New errors on the site', 'ok',
      'No new kind of error in the last hour.')
  end;

  -- ── Registration attempts ──
  with failed as (
    select l.*,
           coalesce(l.error_message, '') ~* v_network as is_network,
           coalesce(l.code, 'UNKNOWN') = any (v_system) as is_system
      from public.registration_log l
     where l.status = 'FAILED'
       and l.stage in ('SUBMIT', 'PAYMENT')
       and (v_ev.id is null or l.event_id = v_ev.id)
       and l.created_at > now() - interval '15 minutes'
       -- Not a late arrival from a phone that was offline.
       and coalesce(l.client_at, l.created_at) > now() - interval '20 minutes'
  )
  select count(distinct coalesce(lower(email), client_id, id::text)) filter (where is_system and not is_network),
         string_agg(distinct format('%s %s (%s, %s): %s',
                      coalesce(first_name, ''), coalesce(last_name, ''),
                      coalesce(phone, 'no phone'), coalesce(category, '?'),
                      left(coalesce(error_message, code, ''), 100)), '; ')
           filter (where is_system and not is_network),
         count(distinct coalesce(lower(email), client_id, id::text)) filter (where is_network)
    into v_n, v_txt, v_n2
    from failed;
  v_out := v_out || case
    when v_n >= 2 then public._health_check('attempts.failed', 'Registration attempts', 'Registrations go through', 'fail',
      format('%s people failed to register in the last 15 minutes: %s', v_n, left(v_txt, 800)),
      'Admin -> Activity -> Needs follow-up: call them once it is fixed.', 'now')
    when v_n = 1 then public._health_check('attempts.failed', 'Registration attempts', 'Registrations go through', 'warn',
      format('A registration failed in the last 15 minutes: %s', left(v_txt, 400)),
      'Admin -> Activity has the full error. Call them if they do not get in.', 'now')
    when v_n2 >= 3 then public._health_check('attempts.failed', 'Registration attempts', 'Registrations go through', 'warn',
      format('%s people''s registrations could not reach the server in 15 minutes.', v_n2),
      'Check the Website and Registration form stages.')
    else public._health_check('attempts.failed', 'Registration attempts', 'Registrations go through', 'ok',
      'No failed registrations in the last 15 minutes.')
  end;

  return v_out;
end $$;

comment on function public.health_db_checks() is
  'Service role only. The health checks the database answers itself (race data, reservations, refunds, payment conversion, bibs, settlement, email queue, scheduled jobs, visitor errors, failed registrations), as a JSON array of {id, stage, label, status ok|warn|fail|skip, detail, hint, notify} (0034).';

-- ── Store a run, decide what to email ───────────────────────────────────────
-- An email goes out when a check starts failing: at once for checks marked
-- notify = now, after two runs in a row (ten minutes) otherwise, so one blip
-- is not an email. A failing (not just warning) check is repeated every hour
-- while it lasts. When an emailed check is fine again, an all-clear.
create or replace function public.record_health_run(p_source text, p_started_at timestamptz, p_checks jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  s          public.health_settings%rowtype;
  v_run      bigint;
  c          jsonb;
  v_id       text;
  v_status   text;
  v_notify   text;
  v_prev     public.health_state%rowtype;
  v_found    boolean;
  v_streak   integer;
  v_need     integer;
  v_muted    boolean;
  v_rank     integer := 0;
  v_item     jsonb;
  v_problems  jsonb := '[]'::jsonb;
  v_reminders jsonb := '[]'::jsonb;
  v_recovered jsonb := '[]'::jsonb;
  v_ok   integer := 0;
  v_warn integer := 0;
  v_fail integer := 0;
begin
  select * into s from public.health_settings where id = 1;
  v_muted := not coalesce(s.enabled, true) or coalesce(s.muted_until > now(), false);

  insert into public.health_runs (started_at, finished_at, source, duration_ms)
  values (coalesce(p_started_at, now()), now(), coalesce(left(p_source, 20), 'cron'),
          greatest((extract(epoch from now() - coalesce(p_started_at, now())) * 1000)::integer, 0))
  returning id into v_run;

  for c in select value from jsonb_array_elements(coalesce(p_checks, '[]'::jsonb)) loop
    v_id := left(nullif(btrim(c->>'id'), ''), 80);
    v_status := lower(coalesce(c->>'status', ''));
    if v_id is null or v_status not in ('ok', 'warn', 'fail', 'skip') then
      continue;
    end if;
    v_rank := v_rank + 1;
    v_notify := coalesce(c->>'notify', 'confirm');

    if v_status = 'ok' then v_ok := v_ok + 1;
    elsif v_status = 'warn' then v_warn := v_warn + 1;
    elsif v_status = 'fail' then v_fail := v_fail + 1;
    end if;

    insert into public.health_checks (run_id, check_id, stage, label, status, detail, hint, latency_ms, data)
    values (v_run, v_id,
            left(coalesce(c->>'stage', 'Other'), 60),
            left(coalesce(c->>'label', v_id), 120),
            v_status,
            left(c->>'detail', 2000),
            left(c->>'hint', 1000),
            case when (c->>'latency_ms') ~ '^[0-9]{1,7}$' then (c->>'latency_ms')::integer end,
            case when jsonb_typeof(c->'data') = 'object' then c->'data' end);

    select * into v_prev from public.health_state where check_id = v_id;
    v_found := found;

    v_streak := case
      when v_status in ('warn', 'fail') and v_found and v_prev.status = v_status then v_prev.fail_streak + 1
      when v_status in ('warn', 'fail') then 1
      else 0 end;
    v_need := case when v_notify = 'now' then 1 else 2 end;

    insert into public.health_state as h
      (check_id, stage, label, rank, status, detail, hint, latency_ms, since, last_checked_at, fail_streak)
    values (v_id,
            left(coalesce(c->>'stage', 'Other'), 60),
            left(coalesce(c->>'label', v_id), 120),
            v_rank, v_status,
            left(c->>'detail', 2000),
            left(c->>'hint', 1000),
            case when (c->>'latency_ms') ~ '^[0-9]{1,7}$' then (c->>'latency_ms')::integer end,
            now(), now(), v_streak)
    on conflict (check_id) do update set
      stage           = excluded.stage,
      label           = excluded.label,
      rank            = excluded.rank,
      status          = excluded.status,
      detail          = excluded.detail,
      hint            = excluded.hint,
      latency_ms      = excluded.latency_ms,
      since           = case when h.status = excluded.status then h.since else now() end,
      last_checked_at = now(),
      fail_streak     = excluded.fail_streak;

    v_item := jsonb_strip_nulls(jsonb_build_object(
      'id', v_id,
      'stage', left(coalesce(c->>'stage', 'Other'), 60),
      'label', left(coalesce(c->>'label', v_id), 120),
      'status', v_status,
      'detail', left(c->>'detail', 2000),
      'hint', left(c->>'hint', 1000),
      'since', case when v_found and v_prev.status = v_status then v_prev.since else now() end));

    -- Muted or switched off: record everything, email nothing, and leave the
    -- "emailed" markers alone so a problem still open afterwards is reported.
    continue when v_muted;

    if v_status in ('warn', 'fail') and v_streak >= v_need
       and (not v_found or v_prev.alerted_status is null
            or (v_prev.alerted_status = 'warn' and v_status = 'fail'
                and coalesce(v_prev.last_alert_at, '-infinity'::timestamptz) < now() - interval '30 minutes')) then
      v_problems := v_problems || jsonb_build_array(v_item);
      update public.health_state
         set alerted_status = v_status,
             last_alert_at  = now(),
             alert_since    = coalesce(alert_since, (v_item->>'since')::timestamptz),
             alert_detail   = left(c->>'detail', 2000)
       where check_id = v_id;
    elsif v_status = 'fail' and v_found and v_prev.alerted_status = 'fail'
          and v_prev.last_alert_at < now() - interval '60 minutes' then
      v_reminders := v_reminders || jsonb_build_array(
        v_item || jsonb_build_object('since', coalesce(v_prev.alert_since, v_prev.since)));
      update public.health_state
         set last_alert_at = now(), alert_detail = left(c->>'detail', 2000)
       where check_id = v_id;
    elsif v_status = 'ok' and v_found and v_prev.alerted_status is not null and v_prev.status = 'ok' then
      -- Fine two runs in a row before the all-clear, so a check that flaps is
      -- one email (plus the hourly reminder), not one every five minutes.
      v_recovered := v_recovered || jsonb_build_array(v_item || jsonb_strip_nulls(jsonb_build_object(
        'was', v_prev.alerted_status,
        'since', v_prev.alert_since,
        'previous_detail', v_prev.alert_detail)));
      update public.health_state
         set alerted_status = null, alert_since = null, alert_detail = null
       where check_id = v_id;
    elsif v_status = 'warn' and v_found and v_prev.alerted_status = 'fail' then
      -- Better but not fixed: no email, and the next failure counts as new.
      update public.health_state set alerted_status = 'warn' where check_id = v_id;
    end if;
  end loop;

  update public.health_runs
     set ok_count = v_ok, warn_count = v_warn, fail_count = v_fail,
         alerted = jsonb_array_length(v_problems) + jsonb_array_length(v_reminders) + jsonb_array_length(v_recovered) > 0
   where id = v_run;

  -- Housekeeping, now and then.
  if random() < 0.05 then
    delete from public.health_checks where checked_at < now() - interval '7 days';
    delete from public.health_runs   where finished_at < now() - interval '30 days';
    delete from public.health_alerts where created_at < now() - interval '90 days';
  end if;

  return jsonb_build_object(
    'run_id',     v_run,
    'muted',      v_muted,
    'recipients', to_jsonb(public._health_recipients()),
    'from',       s.alert_from,
    'problems',   v_problems,
    'reminders',  v_reminders,
    'recovered',  v_recovered,
    'failing',    coalesce((
                    select jsonb_agg(jsonb_build_object('id', check_id, 'stage', stage, 'label', label,
                                                        'status', status, 'detail', detail, 'hint', hint,
                                                        'since', since)
                                     order by public._health_stage_rank(stage), rank)
                      from public.health_state
                     where status in ('warn', 'fail') and last_checked_at > now() - interval '1 minute'
                  ), '[]'::jsonb),
    'counts',     jsonb_build_object('ok', v_ok, 'warn', v_warn, 'fail', v_fail)
  );
end $$;

comment on function public.record_health_run(text, timestamptz, jsonb) is
  'Service role only. Stores one health check run (an array of checks), updates health_state, and returns which problems started, are still failing an hour on, or recovered -- what the health-check function emails about (0034).';

create or replace function public.health_record_alert(
  p_kind text, p_subject text, p_body text, p_recipients text[],
  p_sent boolean, p_error text default null, p_provider_id text default null
)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.health_alerts (kind, subject, body, recipients, sent, error, provider_id)
  values (left(p_kind, 30), left(coalesce(p_subject, ''), 300), left(p_body, 20000), p_recipients,
          coalesce(p_sent, false), left(p_error, 1000), left(p_provider_id, 100));
$$;

-- The function tells the database where it lives, who emails come from, and
-- the Resend key -- copied into Vault so the watchdog can still email when the
-- function cannot run. Updates only what changed.
create or replace function public.health_sync_settings(p_function_url text, p_alert_from text, p_resend_key text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_id      uuid;
  v_current text;
begin
  update public.health_settings
     set function_url = coalesce(nullif(btrim(p_function_url), ''), function_url),
         alert_from   = coalesce(nullif(btrim(p_alert_from), ''), alert_from)
   where id = 1
     and (function_url is distinct from coalesce(nullif(btrim(p_function_url), ''), function_url)
          or alert_from is distinct from coalesce(nullif(btrim(p_alert_from), ''), alert_from));

  if nullif(p_resend_key, '') is null or to_regclass('vault.decrypted_secrets') is null then
    return false;
  end if;

  execute 'select id, decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
     into v_id, v_current using 'health_alert_resend_key';
  if v_id is null then
    execute 'select vault.create_secret($1, $2, $3)'
      using p_resend_key, 'health_alert_resend_key',
            'Resend key the health watchdog (0034) emails alerts with. Copied by the health-check function from its RESEND_API_KEY.';
  elsif v_current is distinct from p_resend_key then
    execute 'select vault.update_secret($1, $2)' using v_id, p_resend_key;
  end if;
  return true;
exception when others then
  raise warning 'health_sync_settings: %', sqlerrm;
  return false;
end $$;

-- ── Calling the function (pg_cron, every five minutes) ──────────────────────
create or replace function public.health_invoke(p_source text default 'cron')
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  s    public.health_settings%rowtype;
  v_id bigint;
begin
  select * into s from public.health_settings where id = 1;
  if not found or not s.enabled or s.function_url is null then
    return null;
  end if;
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'net' and p.proname = 'http_post') then
    return null;
  end if;

  execute $q$
    select net.http_post(
      url                  := $1,
      body                 := jsonb_build_object('source', $2::text),
      headers              := jsonb_build_object('Content-Type', 'application/json', 'x-health-token', $3::text),
      timeout_milliseconds := 60000)
  $q$ into v_id using s.function_url, coalesce(p_source, 'cron'), s.token;

  update public.health_settings set last_invoked_at = now(), last_request_id = v_id where id = 1;
  return v_id;
exception when others then
  raise warning 'health_invoke: %', sqlerrm;
  return null;
end $$;

-- ── The watchdog: when the checks themselves stop ───────────────────────────
-- Runs inside Postgres, so it keeps going when the API in front of it is
-- blocked. It reads what pg_net got back for the latest call to the function,
-- and emails through Resend directly:
--   * at once, when that call was refused with 402 (Supabase restricted the
--     project) -- the 7 Dec failure;
--   * when no run has finished for 11 minutes, whatever the reason.
-- One email an hour at most, and one when runs resume.
create or replace function public.health_watchdog()
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  s          public.health_settings%rowtype;
  v_last     timestamptz;
  v_status   integer;
  v_timedout boolean;
  v_error    text;
  v_content  text;
  v_reason   text;
  v_key      text;
  v_to       text[];
  v_subject  text;
  v_body     text;
  v_stale    boolean;
  v_blocked  boolean := false;
  v_has_net  boolean;
begin
  select * into s from public.health_settings where id = 1;
  if not found or not s.enabled then
    return 'disabled';
  end if;
  if s.last_invoked_at is null then
    return 'not started';
  end if;

  select max(finished_at) into v_last from public.health_runs;

  v_has_net := exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                        where n.nspname = 'net' and p.proname = 'http_post');

  if s.last_request_id is not null and to_regclass('net._http_response') is not null then
    execute 'select status_code, timed_out, error_msg, left(content, 300) from net._http_response where id = $1'
       into v_status, v_timedout, v_error, v_content using s.last_request_id;
    v_blocked := coalesce(v_status = 402, false)
                 or coalesce(v_content, '') ilike '%service for this project is restricted%';
    v_reason := case
      when v_status is null and v_error is null and v_timedout is not true then null
      when v_timedout then 'the call to the health-check function timed out'
      when v_error is not null then 'the call failed: ' || left(v_error, 200)
      else format('the health-check function answered HTTP %s: %s', v_status, coalesce(v_content, ''))
    end;
  end if;

  -- Before the first run has finished, only a refused or failed call is news.
  v_stale := case when v_last is null then v_reason is not null and coalesce(v_status, 0) <> 200
                  else v_last < now() - interval '11 minutes' end;

  -- Healthy.
  if not v_stale and not v_blocked then
    if s.watchdog_state = 'stale' then
      update public.health_settings set watchdog_state = 'ok', watchdog_note = null where id = 1;
      v_subject := 'GODA site: health checks are running again';
      v_body := format(E'The five-minute health checks are running again (latest run %s IST).\n\nCheck Admin -> Health for anything still failing.',
                       public._ist(v_last));
    else
      return 'ok';
    end if;
  else
    update public.health_settings
       set watchdog_note = coalesce(v_reason, 'no run has finished since ' || coalesce(public._ist(v_last), 'the start'))
     where id = 1;
    if s.watchdog_state = 'stale' and s.watchdog_alerted_at > now() - interval '60 minutes' then
      return 'stale (alerted within the hour)';
    end if;
    if coalesce(s.muted_until > now(), false) then
      return 'stale (muted)';
    end if;
    update public.health_settings set watchdog_state = 'stale', watchdog_alerted_at = now() where id = 1;
    if v_blocked then
      v_subject := 'GODA site DOWN: Supabase has restricted the project';
      v_body := E'Supabase is refusing requests to the project, so the website cannot load race details, take registrations or show the admin panel.\n\n'
             || format(E'What the database saw: %s\n\n', coalesce(v_reason, 'HTTP 402'))
             || E'Fix: Supabase dashboard -> Organization -> Billing / Usage. Upgrade the plan or raise the spend cap; service returns within minutes.\n'
             || E'Then post on the groups that anyone whose registration failed should try again.';
    else
      v_subject := 'GODA site: health checks stopped running';
      v_body := format(E'No health check has finished since %s IST.\n\nWhy, as far as the database can tell: %s\n\n',
                       coalesce(public._ist(v_last), 'they were set up'),
                       coalesce(v_reason, 'no answer recorded for the latest call'))
             || E'If the website is also down, check the Supabase dashboard (project status, Usage, Billing).\n'
             || E'If the website works, the health-check function itself is failing: Supabase -> Edge Functions -> health-check -> Logs.';
    end if;
  end if;

  v_to := public._health_recipients();
  if to_regclass('vault.decrypted_secrets') is not null then
    execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
       into v_key using 'health_alert_resend_key';
  end if;

  if v_key is null or s.alert_from is null or coalesce(array_length(v_to, 1), 0) = 0 or not v_has_net then
    insert into public.health_alerts (kind, subject, body, recipients, sent, error)
    values (case when v_stale or v_blocked then 'watchdog' else 'watchdog_recovered' end,
            v_subject, v_body, v_to, false, 'No Resend key in Vault, no sender, no recipients or no pg_net');
    return 'could not email';
  end if;

  execute $q$
    select net.http_post(
      url     := 'https://api.resend.com/emails',
      body    := jsonb_build_object('from', $1::text, 'to', to_jsonb($2::text[]), 'subject', $3::text, 'text', $4::text),
      headers := jsonb_build_object('Authorization', 'Bearer ' || $5::text, 'Content-Type', 'application/json'),
      timeout_milliseconds := 10000)
  $q$ using s.alert_from, v_to, v_subject, v_body, v_key;

  insert into public.health_alerts (kind, subject, body, recipients, sent)
  values (case when v_stale or v_blocked then 'watchdog' else 'watchdog_recovered' end, v_subject, v_body, v_to, true);

  return case when v_stale or v_blocked then 'stale (emailed)' else 'recovered (emailed)' end;
exception when others then
  raise warning 'health_watchdog: %', sqlerrm;
  return 'error: ' || sqlerrm;
end $$;

-- ── Admin ───────────────────────────────────────────────────────────────────
create or replace function public.admin_health_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  s     public.health_settings%rowtype;
  v_run public.health_runs%rowtype;
begin
  if not public.is_admin() then
    raise exception 'NOT_ADMIN' using errcode = '42501';
  end if;

  select * into s from public.health_settings where id = 1;
  select * into v_run from public.health_runs order by finished_at desc limit 1;

  return jsonb_build_object(
    'settings', jsonb_build_object(
      'enabled',          s.enabled,
      'alert_emails',     s.alert_emails,
      'recipients',       public._health_recipients(),
      'muted_until',      s.muted_until,
      'watchdog_state',   s.watchdog_state,
      'watchdog_note',    s.watchdog_note,
      'last_invoked_at',  s.last_invoked_at,
      'configured',       s.function_url is not null,
      'can_email',        s.alert_from is not null
    ),
    'last_run', case when v_run.id is null then null else jsonb_build_object(
      'id', v_run.id, 'started_at', v_run.started_at, 'finished_at', v_run.finished_at,
      'source', v_run.source, 'duration_ms', v_run.duration_ms,
      'ok', v_run.ok_count, 'warn', v_run.warn_count, 'fail', v_run.fail_count) end,
    'checks', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', h.check_id, 'stage', h.stage, 'label', h.label, 'status', h.status,
               'detail', h.detail, 'hint', h.hint, 'latency_ms', h.latency_ms,
               'since', h.since, 'last_checked_at', h.last_checked_at,
               'alerted', h.alerted_status is not null,
               'stale', h.last_checked_at < coalesce(v_run.started_at, now()) - interval '1 minute')
             order by public._health_stage_rank(h.stage), h.rank)
        from public.health_state h
       where h.last_checked_at > now() - interval '1 day'
    ), '[]'::jsonb),
    'runs', coalesce((
      select jsonb_agg(jsonb_build_object('finished_at', r.finished_at, 'source', r.source,
                                          'ok', r.ok_count, 'warn', r.warn_count, 'fail', r.fail_count)
                       order by r.finished_at desc)
        from (select * from public.health_runs order by finished_at desc limit 36) r
    ), '[]'::jsonb),
    'alerts', coalesce((
      select jsonb_agg(jsonb_build_object('created_at', a.created_at, 'kind', a.kind, 'subject', a.subject,
                                          'sent', a.sent, 'error', a.error, 'recipients', a.recipients)
                       order by a.created_at desc)
        from (select * from public.health_alerts order by created_at desc limit 15) a
    ), '[]'::jsonb)
  );
end $$;

create or replace function public.admin_run_health_check()
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_admin() then
    raise exception 'NOT_ADMIN' using errcode = '42501';
  end if;
  return public.health_invoke('manual');
end $$;

create or replace function public.admin_update_health_settings(
  p_alert_emails text[]      default null,
  p_enabled      boolean     default null,
  p_muted_until  timestamptz default null,
  p_unmute       boolean     default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_emails text[];
  v_bad    text;
begin
  if not public.is_admin() then
    raise exception 'NOT_ADMIN' using errcode = '42501';
  end if;

  if p_alert_emails is not null then
    select array_agg(distinct lower(btrim(e)) order by lower(btrim(e)))
      into v_emails
      from unnest(p_alert_emails) e
     where nullif(btrim(e), '') is not null;
    select string_agg(e, ', ') into v_bad
      from unnest(coalesce(v_emails, '{}')) e
     where e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$';
    if v_bad is not null then
      raise exception 'INVALID_EMAIL: %', v_bad using errcode = '22023';
    end if;
    if coalesce(array_length(v_emails, 1), 0) > 10 then
      raise exception 'TOO_MANY_EMAILS' using errcode = '22023';
    end if;
  end if;

  update public.health_settings
     set alert_emails = case when p_alert_emails is null then alert_emails else coalesce(v_emails, '{}') end,
         enabled      = coalesce(p_enabled, enabled),
         muted_until  = case when p_unmute then null
                             when p_muted_until is not null then least(p_muted_until, now() + interval '7 days')
                             else muted_until end,
         updated_at   = now(),
         updated_by   = auth.uid()
   where id = 1;

  return public.admin_health_status() -> 'settings';
end $$;

comment on function public.admin_health_status() is
  'Admin only. Admin -> Health: the latest result of every check, recent runs and alerts, and the alert settings (0034).';
comment on function public.admin_run_health_check() is
  'Admin only. Runs the health checks now (through pg_net); results appear in admin_health_status() within a minute (0034).';
comment on function public.admin_update_health_settings(text[], boolean, timestamptz, boolean) is
  'Admin only. Who gets health alerts (empty = every admin), on/off, and pausing alerts for up to seven days (0034).';

-- ── Who may call what ───────────────────────────────────────────────────────
do $$
declare
  f text;
begin
  -- The edge function's service role, and the scheduler, only.
  foreach f in array array[
    'public.health_db_checks()',
    'public.record_health_run(text, timestamptz, jsonb)',
    'public.health_record_alert(text, text, text, text[], boolean, text, text)',
    'public.health_sync_settings(text, text, text)',
    'public.health_invoke(text)',
    'public.health_watchdog()',
    'public._health_recipients()'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;

  -- Pure helpers: harmless, but nobody outside needs them.
  foreach f in array array[
    'public._health_check(text, text, text, text, text, text, text, jsonb)',
    'public._health_stage_rank(text)',
    'public._ist(timestamptz)',
    'public._site_error_fingerprint(text, text, text)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;

  foreach f in array array[
    'public.admin_health_status()',
    'public.admin_run_health_check()',
    'public.admin_update_health_settings(text[], boolean, timestamptz, boolean)'
  ] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ── Schedules ───────────────────────────────────────────────────────────────
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'goda-health-check') then
      perform cron.unschedule('goda-health-check');
    end if;
    perform cron.schedule('goda-health-check', '*/5 * * * *', 'select public.health_invoke(''cron'')');

    -- Two minutes after each check, by which time pg_net has its answer.
    if exists (select 1 from cron.job where jobname = 'goda-health-watchdog') then
      perform cron.unschedule('goda-health-watchdog');
    end if;
    perform cron.schedule('goda-health-watchdog', '2-59/5 * * * *', 'select public.health_watchdog()');

    raise notice 'Scheduled the health check (every 5 minutes) and its watchdog with pg_cron.';
  else
    raise notice 'pg_cron is not enabled: the health checks run only from Admin -> Health -> Run checks now.';
  end if;
end $$;

-- ── Assert the lockdown ─────────────────────────────────────────────────────
do $$
declare
  bad      text;
  problems text := '';
begin
  for bad in
    select format('%s.%s', table_name, privilege_type)
      from information_schema.role_table_grants
     where table_schema = 'public'
       and table_name in ('site_errors', 'health_settings', 'health_runs', 'health_checks', 'health_state', 'health_alerts')
       and grantee in ('anon', 'authenticated')
  loop
    problems := problems || E'\n  - anon/authenticated still has ' || bad;
  end loop;

  for bad in
    select p.oid::regprocedure::text
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('health_db_checks', 'record_health_run', 'health_record_alert',
                         'health_sync_settings', 'health_invoke', 'health_watchdog', '_health_recipients')
       and (has_function_privilege('anon', p.oid, 'execute')
            or has_function_privilege('authenticated', p.oid, 'execute'))
  loop
    problems := problems || E'\n  - the public can call ' || bad;
  end loop;

  if problems <> '' then
    raise exception '0034 lockdown check failed:%', problems;
  end if;
  raise notice '0034 OK';
end $$;

commit;
