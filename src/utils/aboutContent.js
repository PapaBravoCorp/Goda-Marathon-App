/**
 * Copy for the About page (/about) that does not live in the database.
 *
 * The rest of the page is admin-driven and needs no deploy to change:
 *   - the story paragraphs   -> Admin -> Content -> Homepage ("Our Story")
 *   - the editions           -> Admin -> Past Events (+ Event Settings for the upcoming one)
 *   - "What makes it different" -> Admin -> Content -> Homepage
 *   - guests of honour       -> Admin -> Website
 *   - partners               -> Admin -> Sponsors
 *
 * Edit this file for the organiser block and the team list.
 */

export const ORGANISER = {
  name: 'G5 Foundation',
  // Public file in Supabase Storage (the same logo as the unpublished
  // "G5 Foundation" row in Admin -> Sponsors). The block hides the image if it
  // fails to load.
  logo: 'https://zckzxjuyidetjbxszrex.supabase.co/storage/v1/object/public/past-events/sponsors/g5-logo-1-muy9fugxka5ab.webp',
  // Set once the G5 Foundation site has a public address; the button stays
  // hidden while this is empty.
  website: 'https://g5-foundation.pages.dev',
  paragraphs: [
    'G5 Foundation is the Nashik-based team that started this race and organises it each year with our partners.',
    'We started the Godavari Expedition in March 2025 to get runners off city roads and onto the trails, grassland and ridges around the Gangapur backwaters. The second edition, in October 2025, became the GODA Epic Trail. The third, on 20 December 2026, adds the 21 km half marathon.',
  ],
};

/**
 * Who does what for the current edition. First names only until each person
 * has confirmed how they want to be listed. An empty list hides the section.
 */
export const TEAM = [
  { name: 'Akash', role: 'Partnerships, permissions and medical' },
  { name: 'Aditya', role: 'Route recce, course marking and aid stations' },
  { name: 'Shri', role: 'Volunteers, venue and parking' },
  { name: 'Prabodh', role: 'Website, registrations, medal and tee design' },
  { name: 'Praful', role: 'Photography and film' },
];

/** Shown only when Admin -> Content -> Homepage has no published story. */
export const FALLBACK_STORY = [
  {
    id: 'fallback-story',
    title: 'Where the trail begins, Godavari leads the way.',
    body: 'Organised by G5 Foundation, with the vision of building a stronger connection between running, adventure and the natural landscape of the Godavari.',
  },
];

export const MOTTO = 'Run with Nature. Run for Life.';
