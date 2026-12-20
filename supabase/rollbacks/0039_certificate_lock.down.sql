-- Rollback for 0039_certificate_lock.sql.
--
-- Removes the lock's function and columns, with any phone_last4 set by hand.
-- Results and registrations are not touched. Put the site's earlier version
-- back first: the one that needs this function opens no certificate without it.

begin;

drop function if exists public.open_certificate(text, text, text);

alter table public.race_results drop constraint if exists race_results_phone_last4_check;
alter table public.race_results
  drop column if exists phone_last4,
  drop column if exists wrong_tries,
  drop column if exists wrong_tries_since;

commit;
