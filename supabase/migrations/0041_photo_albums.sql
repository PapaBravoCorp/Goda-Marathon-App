-- 0041_photo_albums.sql
--
-- The /photos page, edited in Admin -> Photos:
--
--   1. photo_albums: one row per Google Drive folder, in tab order.
--   2. site_settings.photos_page_enabled: switches the whole page, and its
--      menu and footer links, on or off.
--
-- The photos stay on Drive. A row holds only the folder's id (the part after
-- /folders/ in its link), so it can only ever point at a Drive folder, and
-- nothing is copied into Supabase Storage. /api/photos lists a published
-- folder and the page loads Drive's own thumbnails. The folder must be shared
-- as "Anyone with the link can view".
--
-- Seeded with the three GODA 2026 albums that were hard-coded on the page.
--
-- Additive only. Until this runs, the page is on and shows those three
-- built-in albums, and Admin -> Photos says it is waiting for this file. Safe to re-run. Run
-- after 0040.

create table if not exists public.photo_albums (
  id            uuid primary key default gen_random_uuid(),
  slug          text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  label         text not null check (btrim(label) <> '' and length(label) <= 40),
  folder_id     text not null unique check (folder_id ~ '^[A-Za-z0-9_-]{10,100}$'),
  display_order integer not null default 0,
  is_published  boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

comment on table public.photo_albums is
  'Photo albums on the /photos page, one per Google Drive folder, shown as tabs in display order. The first visible album opens first.';
comment on column public.photo_albums.slug is
  'Short name in the page address, /photos?album=<slug>. Lowercase letters, digits and hyphens.';
comment on column public.photo_albums.label is
  'The tab''s name on the page, e.g. "Highlights" or a photographer''s name.';
comment on column public.photo_albums.folder_id is
  'The Google Drive folder id (from drive.google.com/drive/folders/<id>). Never a full URL.';
comment on column public.photo_albums.is_published is
  'false keeps an album off the site. A hidden row is not readable with the public key.';

drop trigger if exists photo_albums_touch_updated_at on public.photo_albums;
create trigger photo_albums_touch_updated_at
  before update on public.photo_albums
  for each row execute function public.touch_updated_at();

-- Same shape as promo_videos (0021).
alter table public.photo_albums enable row level security;

drop policy if exists photo_albums_public_read  on public.photo_albums;
drop policy if exists photo_albums_admin_insert on public.photo_albums;
drop policy if exists photo_albums_admin_update on public.photo_albums;
drop policy if exists photo_albums_admin_delete on public.photo_albums;

create policy photo_albums_public_read on public.photo_albums
  for select using (is_published or public.is_admin());

create policy photo_albums_admin_insert on public.photo_albums
  for insert to authenticated with check (public.is_admin());

create policy photo_albums_admin_update on public.photo_albums
  for update to authenticated using (public.is_admin()) with check (public.is_admin());

create policy photo_albums_admin_delete on public.photo_albums
  for delete to authenticated using (public.is_admin());

-- Second layer, independent of the policies above.
revoke insert, update, delete, truncate on public.photo_albums from anon;
grant select on public.photo_albums to anon, authenticated;
grant insert, update, delete on public.photo_albums to authenticated;

-- ── Seed: the albums the page shipped with ─────────────────────────────────
insert into public.photo_albums (slug, label, folder_id, display_order) values
  ('highlights',    'Highlights',    '1b4KCCXvpBAyiyUMC2ZYSDhSiFeU8IRp6', 0),
  ('vibecam',       'Vibecam',       '1GXKgWEhNSS0lsmfLr8koflAI_N2T9zXq', 1),
  ('dhurvesh-more', 'Dhurvesh More', '1LRemL4osJ7c332ynvnuUlgWcUxZOcmOn', 2)
on conflict do nothing;

-- ── The on/off switch ──────────────────────────────────────────────────────
alter table public.site_settings
  add column if not exists photos_page_enabled boolean not null default true;

comment on column public.site_settings.photos_page_enabled is
  'false hides the /photos page and its menu and footer links. The albums are kept.';

-- The table's policies and grants from 0018 cover new columns too: everyone
-- reads, only an admin updates.

-- ── Assert the result ───────────────────────────────────────────────────────
do $$
declare
  bad      text;
  problems text := '';
begin
  for bad in
    select format('%s.%s (%s)', tablename, policyname, cmd)
    from pg_policies
    where schemaname = 'public'
      and tablename in ('photo_albums', 'site_settings')
      and cmd <> 'SELECT'
      and (roles = '{public}' or 'anon' = any (roles))
  loop
    problems := problems || E'\n  - policy reachable by anon: ' || bad;
  end loop;

  for bad in
    select table_name || ': ' || grantee || ' ' || privilege_type
    from information_schema.role_table_grants
    where table_schema = 'public'
      and table_name in ('photo_albums', 'site_settings')
      and grantee = 'anon'
      and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
  loop
    problems := problems || E'\n  - still granted: ' || bad;
  end loop;

  if problems <> '' then
    raise exception E'0041 left something writable anonymously:%s', problems;
  end if;
end $$;
