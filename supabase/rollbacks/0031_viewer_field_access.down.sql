-- Rollback for 0031_viewer_field_access.sql
--
-- Removes the per-viewer switches and the four functions 0031 added. Viewers
-- keep the Stats tab and the masked runner list from 0023 (the Runners tab
-- falls back to it), and Admin -> Team says the migration is not applied.
-- Admins are unaffected. Run this BEFORE 0023's and 0022's rollbacks if you
-- are removing those too: list_runners() uses 0023's masking helpers.
--
-- The switches themselves are deleted with their columns, so re-applying 0031
-- starts every viewer with everything off again.
--
-- If the migration was applied with `supabase db push`, also mark it reverted:
--   npm run supabase -- migration repair --status reverted 0031

begin;

drop function if exists public.set_stats_viewer_access(uuid, boolean, boolean, boolean, boolean, boolean, boolean, boolean);
drop function if exists public.list_stats_viewers();
drop function if exists public.list_runners(text);
drop function if exists public.get_runner_access();

alter table public.stats_viewers
  drop column if exists show_phone,
  drop column if exists show_email,
  drop column if exists show_emergency_contact,
  drop column if exists show_medical,
  drop column if exists show_age_gender,
  drop column if exists show_address_club,
  drop column if exists updated_at,
  drop column if exists updated_by;

-- 0022's description, as it was before 0031.
comment on table public.stats_viewers is
  'Team members who may call get_reg_stats() and nothing more. Not admins: membership here grants no table access. Managed by hand in the SQL editor (see README, "Stats viewers").';

commit;
