/**
 * The 3K obstacle run's course, shown under Course Map on Event Details as a tab
 * beside the GPX maps. It is in code because the obstacles are numbered to match
 * the organisers' layout picture.
 *
 * It belongs to one edition: a new event shows nothing here until this is
 * replaced and `eventId` changed, rather than last year's obstacles.
 */
export const OBSTACLE_COURSE = {
  eventId: 'goda-2026',
  // `layout` is the track cut from the organisers' poster; `poster` is all of it.
  layout: { src: '/images/obstacle-course/layout-2026.webp', width: 888, height: 672 },
  poster: '/images/obstacle-course/poster-2026.webp',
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
    { title: 'Warm up', text: 'Stretch well first, to avoid muscle pulls in the chilly morning.' },
    { title: 'Safe landings', text: 'Climb down ropes slowly, do not slide, and bend your knees when you land.' },
    { title: 'Watch your step', text: 'Step in the centre of tires and blocks, and keep a safe distance from others.' },
    { title: 'Pack spares', text: 'Bring a towel and dry clothes for the return trip.' },
  ],
};

/** The category this course is for: that edition's, with "Obstacle" in its name or distance. */
export const isObstacleRun = (cat) =>
  cat?.event_id === OBSTACLE_COURSE.eventId && /obstacle/i.test(`${cat.name ?? ''} ${cat.distance ?? ''}`);
