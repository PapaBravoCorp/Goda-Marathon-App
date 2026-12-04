import React from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Trophy, Medal, Gift } from 'lucide-react';
import { Button } from './Button';
import {
  PRIZE_PURSE, PRIZE_GROUPS, DISTANCE_PRIZES, HAMPER_DISTANCES,
  categoryForKm, distanceTotal, formatRupees,
} from '../utils/prizeMoney';

/** "21 Km Goda Mahayatra" -> "Goda Mahayatra": the card already shows the distance. */
function withoutDistance(name) {
  return String(name || '').replace(/^\s*[\d.]+\s*(km|k)\b[\s:–-]*/i, '').trim();
}

/** "Kumbh Challenge (3K)", or the poster's own label when no category matches. */
function hamperLabel(categories, { km, tag }) {
  const name = withoutDistance(categoryForKm(categories, km)?.name);
  return name ? `${name} (${km}K)` : tag;
}

/**
 * One card per prize distance, the four age/gender groups each amount is paid
 * in, and the gift-hamper note for the short distances. Used on the homepage
 * band and on the Event Details page. Amounts live in utils/prizeMoney.js.
 */
export function PrizeCards({ categories }) {
  const hampers = HAMPER_DISTANCES.map(h => hamperLabel(categories, h));

  return (
    <div className="prize-body">
      <div className="prize-grid">
        {DISTANCE_PRIZES.map(prize => {
          const name = withoutDistance(categoryForKm(categories, prize.km)?.name) || prize.tag;
          return (
            <article key={prize.km} className="prize-card">
              <header className="prize-card-head">
                <span className="prize-card-distance">{prize.km} KM</span>
                <span className="prize-card-name">{name}</span>
              </header>
              <dl className="prize-card-rows">
                <div className="prize-row is-first">
                  <dt><Trophy size={18} aria-hidden="true" /> 1st</dt>
                  <dd>{formatRupees(prize.first)}</dd>
                </div>
                <div className="prize-row">
                  <dt><Medal size={18} aria-hidden="true" /> 2nd</dt>
                  <dd>{formatRupees(prize.second)}</dd>
                </div>
              </dl>
              <p className="prize-card-per">In each of the {PRIZE_GROUPS.length} groups</p>
              <footer className="prize-card-total">
                <span>Total</span>
                <strong>{formatRupees(distanceTotal(prize))}</strong>
              </footer>
            </article>
          );
        })}
      </div>

      <div className="prize-groups">
        <span className="prize-groups-label">Prizes paid in every group</span>
        <ul>
          {PRIZE_GROUPS.map(group => <li key={group}>{group}</li>)}
        </ul>
      </div>

      <p className="prize-hampers">
        <Gift size={18} aria-hidden="true" />{hampers.join(' and ')}: gift hampers
      </p>
    </div>
  );
}

/**
 * The homepage's prize money band, straight before the categories so the
 * purse leads into "choose your distance". Linkable as /#prizes.
 */
export function PrizeMoney({ categories, registrationOpen }) {
  return (
    <section id="prizes" className="section prize-section" data-theme="dark" aria-labelledby="prize-heading">
      <div className="container">
        <motion.div
          initial={{ opacity: 0, y: 50 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6 }}
        >
          <h2 id="prize-heading" className="prize-head">
            <span className="prize-eyebrow">Total prize purse</span>
            <span className="prize-purse">{formatRupees(PRIZE_PURSE)}</span>
          </h2>
          <p className="prize-sub">Up for grabs. Are you in?</p>

          <PrizeCards categories={categories} />

          <div className="prize-cta">
            {registrationOpen && (
              <Link to="/register"><Button variant="primary">Register Now</Button></Link>
            )}
            <Link to="/#categories"><Button variant="outline">Find Your Distance</Button></Link>
          </div>
        </motion.div>
      </div>
    </section>
  );
}
