/**
 * Prize money, set in Admin -> Prizes (migration 0032) and stored on the event
 * row (show/hide, purse, tagline, groups) and on each category (cash per place,
 * non-cash note). Pure helpers shared by the homepage band, the category
 * cards, Event Details and the admin preview, so all four always agree.
 *
 * Before 0032 runs the columns are missing and prizeView() returns null:
 * the site shows no prize money rather than guessing.
 */
import { toKm } from './distances';

// The limits the admin form enforces; the database checks the same (0032).
export const MAX_PLACES = 5;
export const MAX_GROUPS = 8;
export const GROUP_MAX_LENGTH = 40;
export const NOTE_MAX_LENGTH = 60;
export const TAGLINE_MAX_LENGTH = 80;
export const MAX_AMOUNT = 10000000;
export const MAX_PURSE = 100000000;

const PLACES = ['1st', '2nd', '3rd', '4th', '5th'];

/** "1st" for 0, "2nd" for 1, … */
export const placeLabel = (index) => PLACES[index] || `${index + 1}th`;

/** True once migration 0032 has run: the event row carries the prize columns. */
export const hasPrizeColumns = (event) => !!event && 'prizes_visible' in event;

/** A category's cash prizes in rupees, 1st first. [] for none. */
export function prizeAmounts(cat) {
  const list = Array.isArray(cat?.prize_amounts) ? cat.prize_amounts : [];
  return list.map(Number).filter(n => Number.isFinite(n) && n > 0);
}

/** A category's non-cash prize ("Gift hampers"), or ''. */
export const prizeNote = (cat) => String(cat?.prize_note ?? '').trim();

/** The groups each place is paid in. [] means one overall prize per place. */
export function prizeGroups(event) {
  const list = Array.isArray(event?.prize_groups) ? event.prize_groups : [];
  return list.map(g => String(g ?? '').trim()).filter(Boolean);
}

/** How many times each place is paid: once per group, or once with no groups. */
export const groupCount = (event) => Math.max(1, prizeGroups(event).length);

/** Everything one category pays out, across all groups. */
export function categoryPrizeTotal(cat, event) {
  return prizeAmounts(cat).reduce((sum, n) => sum + n, 0) * groupCount(event);
}

/** All cash prizes of the edition added up. */
export function totalCashPrizes(event, categories) {
  return (categories || []).reduce((sum, cat) => sum + categoryPrizeTotal(cat, event), 0);
}

/** "21 Km Goda Mahayatra" -> "Goda Mahayatra": the card shows the distance itself. */
export function nameWithoutDistance(name) {
  return String(name || '').replace(/^\s*[\d.]+\s*(km|k)\b[\s:–-]*/i, '').trim();
}

/** "21 KM" from "21 Km"; falls back to the distance as typed. */
export function distanceHeading(cat) {
  const km = toKm(cat?.distance);
  return Number.isFinite(km) && km > 0
    ? `${Number(km.toFixed(1))} KM`
    : String(cat?.distance || '').toUpperCase();
}

/** "Kumbh Challenge (3K)": a category named in a sentence. */
function shortLabel(cat) {
  const km = toKm(cat?.distance);
  const name = nameWithoutDistance(cat?.name) || cat?.name || '';
  return Number.isFinite(km) && km > 0 ? `${name} (${Number(km.toFixed(1))}K)` : name;
}

/** "A", "A and B", "A, B and C". */
function joinNames(names) {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Everything the site shows about prizes, or null when there is nothing to
 * show: switched off in Admin -> Prizes, migration 0032 not run, or no
 * category has a prize.
 *
 * {
 *   purse      headline in rupees, or null to hide it (zero, or no cash at all)
 *   tagline    line under the headline, or ''
 *   groups     ['Men · Below 40', …], or [] for overall prizes
 *   cash       categories with cash prizes, longest distance first
 *   notes      [{ note: 'Gift hampers', label: 'Kumbh Challenge (3K) and Goda Yatra (5K)' }]
 *              for categories whose only prize is not cash
 * }
 */
export function prizeView(event, categories) {
  if (!hasPrizeColumns(event) || !event.prizes_visible) return null;

  const cats = categories || [];
  const cash = cats
    .filter(c => prizeAmounts(c).length > 0)
    .sort((a, b) => (toKm(b.distance) || 0) - (toKm(a.distance) || 0));

  // Categories with the same non-cash prize share one line.
  const byNote = new Map();
  cats
    .filter(c => prizeAmounts(c).length === 0 && prizeNote(c))
    .forEach(c => {
      const note = prizeNote(c);
      byNote.set(note, [...(byNote.get(note) || []), c]);
    });
  const notes = [...byNote].map(([note, list]) => ({ note, label: joinNames(list.map(shortLabel)) }));

  if (cash.length === 0 && notes.length === 0) return null;

  const purse = event.prize_purse ?? totalCashPrizes(event, cats);
  return {
    purse: purse > 0 ? purse : null,
    tagline: String(event.prize_tagline ?? '').trim(),
    groups: prizeGroups(event),
    cash,
    notes,
  };
}

/** ₹15,000: Indian grouping, no decimals. */
export function formatRupees(value) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', maximumFractionDigits: 0,
  }).format(value);
}
