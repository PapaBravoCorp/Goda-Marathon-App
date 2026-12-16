import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Clock, ExternalLink, MapPin, MessageCircle, Phone, ZoomIn } from 'lucide-react';
import {
  OBSTACLE_COURSE, flagOffTimes, hasObstacleCourse, isBeforeOrOnRaceDay, isMapLink, raceWeekendCards,
} from '../utils/raceWeekend';
import './RaceWeekend.css';

/**
 * Event Details, first thing on the page: bib collection, bus and venue (Admin
 * -> Event Settings -> Race Weekend Guide), then every category's flag-off time
 * (Admin -> Categories). Renders nothing when there are neither.
 */
export function RaceWeekendGuide({ event, categories, contacts = [] }) {
  const cards = raceWeekendCards(event);
  const starts = flagOffTimes(categories);
  if (cards.length === 0 && starts.length === 0) return null;

  return (
    <div id="race-weekend" className="rw-guide rw-anchor">
      <h2 className="rw-title">Race Weekend Guide</h2>

      {cards.length > 0 && (
        <div className="rw-cards">
          {cards.map((card, i) => (
            <article key={i} className="rw-card">
              <h3 className="rw-card-title">{card.title}</h3>
              {card.lead && <p className="rw-card-lead">{card.lead}</p>}
              {card.lines.length > 0 && (
                <ul className="rw-card-lines">
                  {card.lines.map((line, li) => <li key={li}>{line}</li>)}
                </ul>
              )}
              {card.link && (
                <a className="btn btn-outline rw-card-link" href={card.link} target="_blank" rel="noopener noreferrer">
                  {isMapLink(card.link)
                    ? <><MapPin size={17} aria-hidden="true" /> Open map</>
                    : <><ExternalLink size={17} aria-hidden="true" /> Open link</>}
                  <span className="sr-only"> for {card.title} (opens in a new tab)</span>
                </a>
              )}
            </article>
          ))}
        </div>
      )}

      {starts.length > 0 && (
        <div id="flag-off" className="rw-starts rw-anchor">
          <h3 className="rw-sub"><Clock size={20} aria-hidden="true" /> Flag-off timings</h3>
          <ul className="rw-starts-list">
            {starts.map(s => (
              <li key={s.id} className="rw-start">
                <span className="rw-start-distance">{s.distance}</span>
                <span className="rw-start-name">
                  {s.name}
                  {s.isObstacle && <Link to="/event#obstacles" className="rw-start-more">See the obstacles</Link>}
                </span>
                <span className="rw-start-time">{s.time}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {contacts.length > 0 && (
        <div className="rw-contacts">
          <span className="rw-contacts-label">Questions?</span>
          {contacts.map(c => (
            <span key={c.telHref} className="rw-contact">
              <a href={c.telHref}><Phone size={15} aria-hidden="true" /> {c.name} <strong>{c.display}</strong></a>
              {c.whatsappHref && (
                <a
                  href={c.whatsappHref}
                  className="rw-contact-wa"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`WhatsApp ${c.name} (opens in a new tab)`}
                >
                  <MessageCircle size={17} aria-hidden="true" />
                </a>
              )}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** The 3K's layout, its 14 obstacles in order and the safety tips. Linkable as /event#obstacles. */
export function ObstacleCourse({ categories }) {
  if (!hasObstacleCourse(categories)) return null;
  const { image, poster, obstacles, tips } = OBSTACLE_COURSE;

  return (
    <div id="obstacles" className="rw-obstacles rw-anchor">
      <h3 style={{ marginBottom: '8px' }}>3K Obstacle Course</h3>
      <p className="text-muted" style={{ marginBottom: '20px' }}>
        {obstacles.length} obstacles, from the {obstacles[0].toLowerCase()} to the finish bell. The numbers match the layout.
      </p>

      <a className="rw-layout" href={poster} target="_blank" rel="noopener noreferrer">
        <img
          src={image.src}
          width={image.width}
          height={image.height}
          alt="Drawn layout of the 3K obstacle course beside the Gangapur dam backwaters, with the obstacles numbered 1 to 14"
          loading="lazy"
          decoding="async"
        />
        <span className="rw-layout-zoom"><ZoomIn size={16} aria-hidden="true" /> View full size<span className="sr-only"> (opens in a new tab)</span></span>
      </a>

      <ol className="rw-obstacle-list">
        {obstacles.map((name, i) => (
          <li key={i}><span className="rw-obstacle-no" aria-hidden="true">{i + 1}</span>{name}</li>
        ))}
      </ol>

      <div className="rw-tips">
        <h4>Safety tips</h4>
        <dl>
          {tips.map(tip => (
            <div key={tip.title}>
              <dt>{tip.title}</dt>
              <dd>{tip.text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

/**
 * Homepage band straight under the hero: in race week most visitors already
 * have an entry and want the when and where, not the sales pitch. Each tile
 * opens its part of Event Details. Gone the day after the race.
 */
export function RaceWeekendBand({ event, categories }) {
  const cards = raceWeekendCards(event);
  if (cards.length === 0 || !isBeforeOrOnRaceDay(event)) return null;
  const starts = flagOffTimes(categories);

  const tiles = [
    ...cards.map(c => ({ to: '/event#race-weekend', title: c.title, text: c.lead })),
    starts.length > 0 && {
      to: '/event#flag-off',
      title: 'Flag-off timings',
      text: starts.length > 1 ? `${starts[0].time} to ${starts[starts.length - 1].time}, by distance` : starts[0].time,
    },
    hasObstacleCourse(categories) && {
      to: '/event#obstacles',
      title: '3K obstacles',
      text: `${OBSTACLE_COURSE.obstacles.length} obstacles and safety tips`,
    },
  ].filter(Boolean);

  return (
    <section className="rw-band" aria-labelledby="rw-band-heading">
      <div className="container">
        <h2 id="rw-band-heading" className="rw-band-title">Race Weekend <span className="accent-text">Guide</span></h2>
        <ul className="rw-band-tiles">
          {tiles.map((t, i) => (
            <li key={i}>
              <Link to={t.to} className="rw-tile">
                <span className="rw-tile-body">
                  <span className="rw-tile-title">{t.title}</span>
                  {t.text && <span className="rw-tile-text">{t.text}</span>}
                </span>
                <ArrowRight size={18} aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
