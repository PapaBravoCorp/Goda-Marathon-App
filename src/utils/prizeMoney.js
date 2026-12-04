/**
 * Prize money for the 2026 edition, as announced on the Sakal x G5 poster.
 *
 * Every amount is paid once in EACH of the four groups below, so a distance's
 * total is (first + second) x 4. The homepage section, the category cards and
 * the Event Details page all read from here: change an amount once and every
 * place updates.
 *
 * Categories are matched by distance (Admin -> Categories, "21 Km" -> 21), so
 * renaming a category in the admin panel does not break the link.
 */
import { toKm } from './distances';

/**
 * The headline figure printed on the poster. Note: the cash prizes below add up
 * to ₹1,68,000 (see totalCashPrizes), not ₹3,00,000. Kept as the poster says
 * so the site matches the published creative; change it here if needed.
 */
export const PRIZE_PURSE = 300000;

/** Each prize is paid in every one of these groups. */
export const PRIZE_GROUPS = [
  'Men · Below 40',
  'Men · Above 40',
  'Women · Below 40',
  'Women · Above 40',
];

/** Cash prizes per distance, per group. `tag` is used only when no category matches. */
export const DISTANCE_PRIZES = [
  { km: 21, tag: 'Half Marathon', first: 15000, second: 5000 },
  { km: 15, tag: 'Epic Trail', first: 10000, second: 3000 },
  { km: 10, tag: 'Epic Trail', first: 7000, second: 2000 },
];

/** Distances that get gift hampers instead of cash. */
export const HAMPER_DISTANCES = [
  { km: 3, tag: '3K Obstacle Run' },
  { km: 5, tag: '5K Run' },
];

const sameKm = (cat, km) => Math.round(toKm(cat?.distance)) === km;

/** The cash prize row for a category, or null when it has none. */
export function prizeForCategory(cat) {
  return DISTANCE_PRIZES.find(p => sameKm(cat, p.km)) || null;
}

/** The live category for a distance, or undefined. */
export function categoryForKm(categories, km) {
  return (categories || []).find(c => sameKm(c, km));
}

/** Everything paid out at one distance, across all four groups. */
export function distanceTotal(prize) {
  return (prize.first + prize.second) * PRIZE_GROUPS.length;
}

/** All cash prizes added up: ₹1,68,000 with the amounts above. */
export function totalCashPrizes() {
  return DISTANCE_PRIZES.reduce((sum, p) => sum + distanceTotal(p), 0);
}

/** ₹15,000 — Indian grouping, no decimals. */
export function formatRupees(value) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency', currency: 'INR', maximumFractionDigits: 0,
  }).format(value);
}
