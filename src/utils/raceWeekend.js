/**
 * Race weekend guide: where and when to collect a bib, catch the bus and start,
 * plus the 3K obstacle course. Shared by Event Details and the homepage band.
 *
 * What can still change before race day is edited in the admin, not here:
 *   cards           Admin -> Event Settings -> Race Weekend Guide items
 *   flag-off times  Admin -> Categories
 * The obstacles are in code because they are numbered to match the layout picture.
 */
import { toKm } from './distances';
import { clockMinutes, indiaToday } from './dates';
import { distanceHeading, nameWithoutDistance } from './prizeMoney';

/** Keeps "9:00 AM" and "19 Dec" on one line, so a time never wraps in the middle. */
const keepTogether = (text) => text
  .replace(/(\d)\s+(AM|PM)\b/gi, '$1\u00A0$2')
  .replace(/(\d)\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/g, '$1\u00A0$2');

/** "First line\nthe rest" → { lead: 'First line', lines: ['the rest'] }. */
export function splitDetails(text) {
  const [lead = '', ...lines] = keepTogether(String(text ?? '')).split('\n').map(l => l.trim()).filter(Boolean);
  return { lead, lines };
}

const isHighlight = (item) => item?.type === 'highlight';
const featureList = (event) => (Array.isArray(event?.features) ? event.features : []);

/** The event's 'highlight' items, with the first line of Details pulled out. */
export function raceWeekendCards(event) {
  return featureList(event).filter(isHighlight).map(item => ({
    title: item.title,
    link: isWebLink(item.link) ? item.link.trim() : null,
    ...splitDetails(item.description),
  }));
}

/** The rest, shown as Event Features lower down Event Details. */
export const otherFeatures = (event) => featureList(event).filter(item => !isHighlight(item));

/** Only http(s) links are ever put in an href. */
export const isWebLink = (value) => /^https?:\/\/\S+$/i.test(String(value ?? '').trim());

export const isMapLink = (value) => /maps\.app\.goo\.gl|goo\.gl\/maps|google\.[a-z.]+\/maps|maps\.google\./i.test(String(value ?? ''));

/** "06:30 AM" → "6:30 AM". Anything else is returned as typed. */
export const shortTime = (value) => keepTogether(String(value ?? '').trim().replace(/^0(?=\d:)/, ''));

/** [{ id, distance: '21 KM', name: 'Goda Mahayatra', time: '6:00 AM' }], earliest start first. */
export function flagOffTimes(categories) {
  return (categories || [])
    .filter(c => c.flag_off_time)
    .map(c => ({
      id: c.id || c.name,
      distance: distanceHeading(c),
      name: nameWithoutDistance(c.name) || c.name,
      time: shortTime(c.flag_off_time),
      minutes: clockMinutes(c.flag_off_time) ?? Infinity,
      km: toKm(c.distance),
      isObstacle: isObstacleCategory(c),
    }))
    .sort((a, b) => a.minutes - b.minutes || b.km - a.km);
}

const isObstacleCategory = (cat) => /obstacle/i.test(`${cat?.name ?? ''} ${cat?.distance ?? ''}`);

/** The obstacle course is shown only while a category is named as one. */
export const hasObstacleCourse = (categories) => (categories || []).some(isObstacleCategory);

/** The homepage band goes away by itself the day after the race. */
export const isBeforeOrOnRaceDay = (event) => !!event?.date && indiaToday() <= event.date;

// ── 3K obstacle course, 2026 ────────────────────────────────────────────────
// `image` is the track from the organisers' poster; `poster` is all of it.
export const OBSTACLE_COURSE = {
  image: { src: '/images/race-weekend/obstacle-layout-2026.webp', width: 888, height: 672 },
  poster: '/images/race-weekend/obstacle-guide-2026.webp',
  obstacles: [
    'Tire Run',
    'Net Crawling',
    'Hurdles',
    'Rope Balance',
    'High Jump',
    'Commando Crawling',
    'Rope Climbing',
    'Cycle Track',
    'Wooden Block Stepping',
    'Balance Beam',
    'Hurdles',
    'Tarzan Swing',
    'Wood / Tire Pulling',
    'Finish Bell',
  ],
  tips: [
    { title: 'Good-grip shoes', text: 'Wear trail or sports shoes. Gloves are recommended for the ropes.' },
    { title: 'No jewellery', text: 'Remove rings, watches and bracelets before you start.' },
    { title: 'Warm up', text: 'Stretch well first. The morning will be chilly and cold muscles pull easily.' },
    { title: 'Safe landings', text: 'Climb down ropes slowly, do not slide, and bend your knees when you land.' },
    { title: 'Watch your step', text: 'Step in the centre of tires and blocks, and keep a safe distance from others.' },
    { title: 'Pack spares', text: 'Bring a towel and dry clothes for the return trip.' },
  ],
};
