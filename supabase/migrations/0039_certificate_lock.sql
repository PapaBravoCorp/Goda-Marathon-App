-- 0039_certificate_lock.sql
--
-- A finisher certificate opens only with the bib and the last 4 digits of that
-- runner's phone number. The results list (get_published_results) stays public:
-- names, times and ranks are a public record, and the certificate page still
-- shows that one line to everyone, which is what "Verify at ..." on a printed
-- certificate points to.
--
-- Which number:
--
--   * race_results.phone_last4 when an organiser has set it. For runners with
--     no registration (entered on the spot), or who no longer have the number
--     they registered with:
--       update public.race_results set phone_last4 = '1234'
--        where event_id = 'goda-2026' and bib = '10244';
--   * otherwise the phone on the paid registration with the same bib, so
--     correcting it in Admin -> Registrations corrects it here too.
--
-- Guessing: 4 digits are 10,000 guesses, and a right one would confirm part of
-- someone's phone number. So five wrong tries close a bib for the rest of the
-- hour, right answers included. The count sits on the result's own row, which
-- is locked while a try is checked, so parallel requests cannot slip past it.
--
-- What this is not: the certificate adds nothing to the public results line
-- except its artwork, so the lock decides who gets one from this site. It does
-- not keep a runner's time private. To do that, hide the results.
--
-- Safe to re-run. Rollback: supabase/rollbacks/0039_certificate_lock.down.sql

begin;

alter table public.race_results
  add column if not exists phone_last4       text,
  add column if not exists wrong_tries       integer not null default 0,
  add column if not exists wrong_tries_since timestamptz;

alter table public.race_results drop constraint if exists race_results_phone_last4_check;
alter table public.race_results add constraint race_results_phone_last4_check
  check (phone_last4 ~ '^[0-9]{4}$');

comment on column public.race_results.phone_last4 is
  'Opens the certificate instead of the registration''s phone, when set (0039). For runners without a registration. Never public.';
comment on column public.race_results.wrong_tries is
  'Wrong phone digits entered for this certificate since wrong_tries_since (0039). Five close it for the hour.';

create or replace function public.open_certificate(p_event_id text, p_bib text, p_last4 text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  c_max constant integer := 5;
  v_row    public.race_results;
  v_answer text;
begin
  select r.* into v_row
    from public.race_results r
    join public.events e on e.id = r.event_id
   where r.event_id = p_event_id
     and r.bib = p_bib
     and r.finish_status = 'FINISHED'
     and e.results_published is true
     for no key update of r;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  -- At most one registration: registrations_event_bib_key.
  v_answer := coalesce(v_row.phone_last4, (
    select right(public._phone10(g.phone), 4)
      from public.registrations g
     where g.event_id = p_event_id and g.bib = p_bib and g.payment_status = 'PAID'
  ));
  if v_answer is null then
    return jsonb_build_object('status', 'no_phone');
  end if;

  -- Not a try: nothing was guessed.
  if p_last4 is null or p_last4 !~ '^[0-9]{4}$' then
    return jsonb_build_object('status', 'incomplete');
  end if;

  if v_row.wrong_tries_since is null or v_row.wrong_tries_since <= now() - interval '1 hour' then
    v_row.wrong_tries := 0;
    v_row.wrong_tries_since := now();
  end if;

  if v_row.wrong_tries >= c_max then
    return jsonb_build_object('status', 'too_many');
  end if;

  if p_last4 <> v_answer then
    update public.race_results
       set wrong_tries = v_row.wrong_tries + 1, wrong_tries_since = v_row.wrong_tries_since
     where id = v_row.id;
    return jsonb_build_object(
      'status', case when v_row.wrong_tries + 1 >= c_max then 'too_many' else 'wrong' end,
      'tries_left', c_max - v_row.wrong_tries - 1);
  end if;

  if v_row.wrong_tries > 0 then
    update public.race_results set wrong_tries = 0, wrong_tries_since = null where id = v_row.id;
  end if;

  -- The same columns the results list shows, name rule (0038) included.
  return jsonb_build_object('status', 'ok', 'certificate', (
    select to_jsonb(p) from public.get_published_results(p_event_id) p where p.bib = p_bib
  ));
end;
$$;

revoke all on function public.open_certificate(text, text, text) from public;
grant execute on function public.open_certificate(text, text, text) to anon, authenticated;

comment on function public.open_certificate(text, text, text) is
  'One published finisher''s certificate, for the bib and the last 4 digits of the runner''s phone (0039). Returns {status: ok | wrong | too_many | no_phone | incomplete | not_found}. Five wrong tries close a bib for the rest of the hour.';

commit;
