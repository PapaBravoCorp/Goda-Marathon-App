import { isWebLink } from './raceWeekend';

/**
 * Trim the items and drop blank ones before saving. Returns an error message
 * instead when an item has details but no title, since the page would show
 * an empty heading, or when a link is not a web address.
 */
export function cleanEventFeatures(items) {
  const cleaned = [];
  for (const item of Array.isArray(items) ? items : []) {
    const title = (item.title || '').trim();
    const description = (item.description || '').trim();
    const link = (item.link || '').trim();
    if (!title && !description && !link) continue;
    if (!title) return { error: 'Every Race Weekend Guide and Event Features item needs a title.' };
    if (link && !isWebLink(link)) {
      return { error: `"${title}": the link must start with https://, e.g. a Google Maps share link.` };
    }
    cleaned.push({
      title,
      description,
      ...(item.type === 'highlight' ? { type: 'highlight' } : {}),
      ...(link ? { link } : {}),
    });
  }
  return { features: cleaned };
}
