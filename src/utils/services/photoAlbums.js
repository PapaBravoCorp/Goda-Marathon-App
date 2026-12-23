import { supabase } from '../supabaseClient';
import { DEFAULT_PHOTO_ALBUMS } from '../photoAlbums';

const TABLE = 'photo_albums';

const isMissingTable = (error) =>
  /photo_albums/i.test(error?.message || '') && /does not exist|schema cache/i.test(error?.message || '');

/**
 * Public: published albums in tab order. Never rejects. Before migration 0041
 * runs, or if the albums cannot be read, the built-in GODA 2026 albums are
 * used, so the page never goes blank because of the database.
 */
export const getPublishedPhotoAlbums = async () => {
  try {
    const { data, error } = await supabase
      .from(TABLE)
      .select('slug, label, folder_id')
      .eq('is_published', true)
      .order('display_order', { ascending: true })
      .order('created_at', { ascending: true });
    if (error) throw error;
    return data || [];
  } catch (error) {
    if (!isMissingTable(error)) console.error('Error fetching photo albums', error);
    return DEFAULT_PHOTO_ALBUMS;
  }
};

/** Admin: every album, hidden ones included. Throws so a missing table is reported. */
export const getAllPhotoAlbums = async () => {
  const { data, error } = await supabase
    .from(TABLE)
    .select('*')
    .order('display_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data || [];
};

export const addPhotoAlbum = async (payload) => {
  const { data, error } = await supabase.from(TABLE).insert([payload]).select().single();
  if (error) throw error;
  return data;
};

export const updatePhotoAlbum = async (id, updates) => {
  const { data, error } = await supabase.from(TABLE).update(updates).eq('id', id).select().single();
  if (error) throw error;
  return data;
};

export const deletePhotoAlbum = async (id) => {
  const { error } = await supabase.from(TABLE).delete().eq('id', id);
  if (error) throw error;
  return true;
};

export const reorderPhotoAlbums = async (orderedIds) => {
  await Promise.all(
    orderedIds.map((id, index) =>
      supabase.from(TABLE).update({ display_order: index }).eq('id', id)
    )
  );
};
