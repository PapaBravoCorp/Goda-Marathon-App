import React from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Trophy, Medal, Gift } from 'lucide-react';
import { Button } from './Button';
import {
  prizeAmounts, prizeNote, placeLabel, nameWithoutDistance, distanceHeading, formatRupees,
} from '../utils/prizeMoney';

/**
 * One card per category with cash prizes, the groups each prize is paid in,
 * and a line per non-cash prize. Takes prizeView()'s result, so the homepage,
 * Event Details and the admin preview all draw the same thing. Set in
 * Admin -> Prizes.
 */
export function PrizeCards({ view }) {
  const { cash, groups, notes } = view;
  const perGroup = Math.max(1, groups.length);

  return (
    <div className="prize-body">
      {cash.length > 0 && (
        <div className="prize-grid">
          {cash.map(cat => {
            const amounts = prizeAmounts(cat);
            const total = amounts.reduce((sum, n) => sum + n, 0) * perGroup;
            const note = prizeNote(cat);
            return (
              <article key={cat.id || cat.name} className="prize-card">
                <header className="prize-card-head">
                  <span className="prize-card-distance">{distanceHeading(cat)}</span>
                  <span className="prize-card-name">{nameWithoutDistance(cat.name) || cat.name}</span>
                </header>
                <dl className="prize-card-rows">
                  {amounts.map((amount, i) => (
                    <div key={i} className={`prize-row${i === 0 ? ' is-first' : ''}`}>
                      <dt>
                        {i === 0 ? <Trophy size={18} aria-hidden="true" /> : <Medal size={18} aria-hidden="true" />}
                        {' '}{placeLabel(i)}
                      </dt>
                      <dd>{formatRupees(amount)}</dd>
                    </div>
                  ))}
                </dl>
                {groups.length > 1 && <p className="prize-card-per">In each of the {groups.length} groups</p>}
                {note && (
                  <p className="prize-card-per prize-card-note">
                    <Gift size={14} aria-hidden="true" />{note}
                  </p>
                )}
                {/* One place in one group: the total would only repeat the 1st prize. */}
                {total !== amounts[0] && (
                  <footer className="prize-card-total">
                    <span>Total</span>
                    <strong>{formatRupees(total)}</strong>
                  </footer>
                )}
              </article>
            );
          })}
        </div>
      )}

      {cash.length > 0 && groups.length > 0 && (
        <div className="prize-groups">
          <span className="prize-groups-label">
            {groups.length > 1 ? 'Prizes paid in every group' : 'Prize group'}
          </span>
          <ul>
            {groups.map(group => <li key={group}>{group}</li>)}
          </ul>
        </div>
      )}

      {notes.map(({ note, label }) => (
        <p key={note} className="prize-hampers">
          <Gift size={18} aria-hidden="true" />{label}: {note}
        </p>
      ))}
    </div>
  );
}

/** The purse as the band's heading, or a plain "Prize Money" when it is hidden. */
export function PrizeHeading({ view, id }) {
  return view.purse ? (
    <h2 id={id} className="prize-head">
      <span className="prize-eyebrow">Total prize purse</span>
      <span className="prize-purse">{formatRupees(view.purse)}</span>
    </h2>
  ) : (
    <h2 id={id} className="prize-head">
      <span className="prize-purse prize-purse--text">Prize Money</span>
    </h2>
  );
}

/**
 * The homepage's prize money band, straight before the categories so the
 * purse leads into "choose your distance". Linkable as /#prizes. Renders
 * nothing when prizeView() found nothing to show.
 */
export function PrizeMoney({ view, registrationOpen }) {
  if (!view) return null;
  return (
    <section id="prizes" className="section prize-section" data-theme="dark" aria-labelledby="prize-heading">
      <div className="container">
        <motion.div
          initial={{ opacity: 0, y: 50 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6 }}
        >
          <PrizeHeading view={view} id="prize-heading" />
          {view.tagline
            ? <p className="prize-sub">{view.tagline}</p>
            : <div className="prize-sub-spacer" aria-hidden="true" />}

          <PrizeCards view={view} />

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
