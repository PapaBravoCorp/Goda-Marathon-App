-- Rollback for 0041_photo_albums.sql.
--
-- Drops the albums table and the Photos page switch. The photos themselves
-- are on Google Drive and are not touched. After this, a site built from this
-- release shows the three built-in albums again with the page on.

drop table if exists public.photo_albums;

alter table public.site_settings
  drop column if exists photos_page_enabled;
