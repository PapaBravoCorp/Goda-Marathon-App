/** Only http(s) links are ever put in an href. */
export const isWebLink = (value) => /^https?:\/\/\S+$/i.test(String(value ?? '').trim());

export const isMapLink = (value) =>
  /^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|maps\.google\.|(www\.)?google\.[a-z.]+\/maps)/i.test(String(value ?? '').trim());

/** The first line of an item's details: by convention its day and time. */
export const featureHeadline = (item) => String(item?.description ?? '').trim().split('\n')[0].trim();

/**
 * Trim the items and drop blank ones before saving. Returns an error message
 * instead when an item has details but no title, since the page would show
 * an empty heading, or when its link is not a web address.
 */
export function cleanEventFeatures(items) {
  const cleaned = [];
  for (const item of Array.isArray(items) ? items : []) {
    const title = (item.title || '').trim();
    const description = (item.description || '').trim();
    const link = (item.link || '').trim();
    if (!title && !description && !link) continue;
    if (!title) return { error: 'Every Features & Expo item needs a title.' };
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
