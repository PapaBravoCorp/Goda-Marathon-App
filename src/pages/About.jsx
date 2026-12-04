import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowRight, Calendar, Camera, ExternalLink, Flag, MapPin, Mountain, Users } from 'lucide-react';

import Seo from '../components/Seo';
import { HeroImage, DEFAULT_HERO_IMAGE } from '../components/HeroImage';
import { Highlights } from '../components/Highlights';
import { FeaturedGuests } from '../components/FeaturedGuests';
import { SponsorsSection } from '../components/Sponsors';

import { getCurrentEvent } from '../utils/services/events';
import { getPublishedPastEvents } from '../utils/services/pastEvents';
import { getPublishedHomepageBlocks } from '../utils/services/homepageBlocks';
import { getPublishedGuests } from '../utils/services/guests';
import { getPublishedSponsors } from '../utils/services/sponsors';
import { useSiteSettings } from '../utils/useSiteSettings';
import { resolveSiteBranding } from '../utils/siteBranding';
import { resolveImageUrl } from '../utils/mediaUrl';
import { formatDisplayDate, formatMonthYear, toInputDate } from '../utils/dates';
import { ORGANISER, TEAM, FALLBACK_STORY, MOTTO } from '../utils/aboutContent';
import './About.css';

const fadeUp = {
  initial: { opacity: 0, y: 40 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true },
  transition: { duration: 0.5 },
};

/** Oldest first. event_date is free text, read as a date where it is one. */
function chronologicalKey(edition) {
  return toInputDate(edition.event_date) || String(edition.year || '');
}

/** "500+" -> "500+ runners"; text that already says what it counts is left alone. */
function runnersLabel(participants) {
  const text = String(participants || '').trim();
  if (!text) return '';
  return /[a-z]/i.test(text) ? text : `${text} runners`;
}

function EditionPhoto({ src, alt }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <span className="ab-edition-photo ab-edition-photo--empty" aria-hidden="true">
        <Mountain size={32} />
      </span>
    );
  }
  return (
    <img
      className="ab-edition-photo"
      src={resolveImageUrl(src, 800)}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}

function OrganiserLogo() {
  const [failed, setFailed] = useState(false);
  if (!ORGANISER.logo || failed) {
    return <span className="ab-org-logo ab-org-logo--text" aria-hidden="true">G5</span>;
  }
  return (
    <span className="ab-org-logo">
      <img src={ORGANISER.logo} alt={`${ORGANISER.name} logo`} onError={() => setFailed(true)} />
    </span>
  );
}

export default function About() {
  const branding = resolveSiteBranding(useSiteSettings());
  const [event, setEvent] = useState(null);
  const [editions, setEditions] = useState([]);
  const [blocks, setBlocks] = useState({ story: [], usp: [], tip: [] });
  const [guests, setGuests] = useState([]);
  const [sponsors, setSponsors] = useState([]);
  const [heroImage, setHeroImage] = useState(null);

  useEffect(() => {
    let cancelled = false;
    // None of these services reject: a failure comes back empty and the
    // section that depends on it stays hidden.
    Promise.all([
      getCurrentEvent(),
      getPublishedPastEvents(),
      getPublishedHomepageBlocks(),
      getPublishedGuests(),
      getPublishedSponsors(),
    ]).then(([ev, pastRows, blockGroups, guestRows, sponsorRows]) => {
      if (cancelled) return;
      setEvent(ev);
      setHeroImage(ev?.hero_image || DEFAULT_HERO_IMAGE);
      setEditions([...pastRows].sort((a, b) => chronologicalKey(a).localeCompare(chronologicalKey(b))));
      setBlocks(blockGroups);
      setGuests(guestRows);
      setSponsors(sponsorRows);
    });
    return () => { cancelled = true; };
  }, []);

  const story = blocks.story.length > 0 ? blocks.story : FALLBACK_STORY;
  const registrationOpen = event?.registration_open ?? true;
  const editionCount = editions.length + (event ? 1 : 0);
  const firstRun = editions[0] ? (formatMonthYear(editions[0].event_date) || editions[0].year) : '';

  const facts = [
    editionCount > 0 && { icon: Flag, label: 'Editions', value: String(editionCount) },
    firstRun && { icon: Calendar, label: 'Running since', value: firstRun },
    event?.location && { icon: MapPin, label: 'Base', value: event.location },
    event?.date && { icon: Mountain, label: 'Next race', value: formatDisplayDate(event.date) },
  ].filter(Boolean);

  return (
    <div className="about-page">
      <Seo
        title="About Us"
        description="The story of the GODA Epic Trail Run: who organises it, how it grew from the first Godavari Expedition in 2025, and the people and partners behind it."
        image={heroImage}
      />

      <section className="ab-hero" data-theme="dark" aria-labelledby="about-title">
        {heroImage && <HeroImage src={heroImage} className="ab-hero-bg" />}
        <div className="ab-hero-overlay" />
        <div className="container ab-hero-content">
          <span className="ab-badge"><Users size={14} aria-hidden="true" /> About us</span>
          <h1 id="about-title">The people and the story behind <span className="accent-text">GODA</span></h1>
          <p>A trail run on the hills around the Gangapur backwaters, Nashik, organised by {ORGANISER.name}.</p>
        </div>
      </section>

      <section className="section" aria-labelledby="story-title">
        <div className="container ab-story">
          <motion.div {...fadeUp}>
            <h2 id="story-title">Our <span className="accent-text">Story</span></h2>
            {story.map(block => (
              <div key={block.id} className="ab-story-block">
                <p className="ab-story-lead">{block.title}</p>
                {block.body && <p className="ab-story-body">{block.body}</p>}
              </div>
            ))}
            <p className="ab-motto">{MOTTO}</p>
          </motion.div>

          {facts.length > 0 && (
            <motion.dl {...fadeUp} className="ab-facts">
              {facts.map(({ icon: Icon, label, value }) => (
                <div key={label} className="ab-fact">
                  <dt><Icon size={16} aria-hidden="true" /> {label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </motion.dl>
          )}
        </div>
      </section>

      {(editions.length > 0 || event) && (
        <section className="section section--alt" aria-labelledby="editions-title">
          <div className="container">
            <motion.div {...fadeUp} className="ab-head">
              <h2 id="editions-title">How It <span className="accent-text">Grew</span></h2>
              <p className="text-muted">Every edition so far, oldest first.</p>
            </motion.div>

            <ol className="ab-editions">
              {editions.map((edition, i) => (
                <motion.li {...fadeUp} key={edition.id} className="ab-edition">
                  <EditionPhoto src={edition.cover_image} alt={`${edition.title}, cover photo`} />
                  <div className="ab-edition-body">
                    <span className="ab-edition-when">
                      Edition {i + 1} · {formatDisplayDate(edition.event_date) || edition.year}
                    </span>
                    <h3>{edition.title}</h3>
                    <div className="ab-edition-meta">
                      {edition.participants && <span><Users size={15} aria-hidden="true" /> {runnersLabel(edition.participants)}</span>}
                      {edition.location && <span><MapPin size={15} aria-hidden="true" /> {edition.location}</span>}
                    </div>
                    {edition.description && <p>{edition.description}</p>}
                    <Link to={`/past-events?edition=${edition.id}`} className="ab-link">
                      <Camera size={16} aria-hidden="true" /> Photos from this edition
                    </Link>
                  </div>
                </motion.li>
              ))}

              {event && (
                <motion.li {...fadeUp} className="ab-edition is-next">
                  <HeroImage src={heroImage} className="ab-edition-photo" sizes="(min-width: 768px) 40vw, 100vw" lazy />
                  <div className="ab-edition-body">
                    <span className="ab-edition-when">
                      {event.edition ? `${event.edition} edition` : 'Next edition'}
                      {event.date && ` · ${formatDisplayDate(event.date)}`}
                    </span>
                    <h3>{event.name || branding.eventHeading}</h3>
                    {event.location && (
                      <div className="ab-edition-meta">
                        <span><MapPin size={15} aria-hidden="true" /> {event.location}</span>
                      </div>
                    )}
                    <p>The next chapter. {registrationOpen ? 'Registrations are open.' : ''}</p>
                    <Link to={registrationOpen ? '/register' : '/event'} className="ab-link">
                      {registrationOpen ? 'Register now' : 'Event details'} <ArrowRight size={16} aria-hidden="true" />
                    </Link>
                  </div>
                </motion.li>
              )}
            </ol>
          </div>
        </section>
      )}

      <section className="section" aria-labelledby="organiser-title">
        <motion.div {...fadeUp} className="container ab-org">
          <OrganiserLogo />
          <div>
            <span className="ab-eyebrow">Organised by</span>
            <h2 id="organiser-title">{ORGANISER.name}</h2>
            {ORGANISER.paragraphs.map(text => <p key={text} className="ab-org-text">{text}</p>)}
            <div className="ab-actions">
              {ORGANISER.website && (
                <a href={ORGANISER.website} target="_blank" rel="noopener noreferrer" className="btn btn-outline">
                  Visit {ORGANISER.name} <ExternalLink size={16} aria-hidden="true" />
                </a>
              )}
              <Link to="/contact" className="btn btn-ghost">Contact us</Link>
            </div>
          </div>
        </motion.div>
      </section>

      <Highlights items={blocks.usp} />

      {TEAM.length > 0 && (
        <section className="section section--alt" aria-labelledby="team-title">
          <div className="container">
            <motion.div {...fadeUp} className="ab-head">
              <h2 id="team-title">The <span className="accent-text">Team</span></h2>
              <p className="text-muted">Who runs what for the {event?.edition ? `${event.edition} edition` : 'race'}.</p>
            </motion.div>
            <ul className="ab-team">
              {TEAM.map(person => (
                <li key={person.name} className="ab-person">
                  <span className="ab-initial" aria-hidden="true">{person.name.charAt(0)}</span>
                  <div>
                    <h3>{person.name}</h3>
                    <p>{person.role}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      <FeaturedGuests guests={guests} heading={branding.guestsHeading} intro={branding.guestsIntro} />

      <SponsorsSection sponsors={sponsors} edition={event?.edition} />

      <section className="section ab-cta" data-theme="dark" aria-labelledby="cta-title">
        <div className="container ab-cta-inner">
          <h2 id="cta-title">Run the <span className="accent-text">next chapter</span></h2>
          <p>{event?.date ? `${formatDisplayDate(event.date)}, ${event.location || 'Nashik'}.` : 'See you on the trail.'}</p>
          <div className="ab-actions">
            <Link to={registrationOpen ? '/register' : '/event'} className="btn btn-primary">
              {registrationOpen ? 'Register now' : 'Event details'}
            </Link>
            <Link to="/past-events" className="btn btn-outline">Past editions</Link>
          </div>
        </div>
      </section>
    </div>
  );
}
