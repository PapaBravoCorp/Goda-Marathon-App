import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Award, Clock, Loader, Search } from 'lucide-react';
import Seo from '../components/Seo';
import DataLoadNotice from '../components/DataLoadNotice';
import { useRaceResults } from '../utils/useRaceResults';
import { averagePace, averageSpeed, ordinal, readCategory } from '../utils/certificate';
import { CURRENT_EVENT, ORGANISATION } from '../utils/constants';
import './Results.css';

/**
 * Race results.
 *
 * Results are a factual record that runners cite, so this page shows only what
 * the timing partner issued (race_results, migration 0037), only once an
 * organiser publishes it, and only what the Privacy Policy says results show.
 *
 * Each distance shows its first three overall and in each prize group (gender
 * and age group, 0040). Everyone finds their own full result by bib or name:
 * time, pace, speed and every rank. Certificates ask for the last 4 digits of
 * the runner's phone number (0039).
 *
 * Distances that were not chip timed (3 km, 5 km) have finishers without a
 * time or rank: they get no tab or top three, only a certificate, which their
 * runners reach by the same search.
 */

// The prize groups, in the order the homepage lists them.
const GROUPS = [
  { gender: 'Male', age: 'Up to 39', label: 'Men · Up to 39' },
  { gender: 'Male', age: '40 & above', label: 'Men · 40 & above' },
  { gender: 'Female', age: 'Up to 39', label: 'Women · Up to 39' },
  { gender: 'Female', age: '40 & above', label: 'Women · 40 & above' },
];
const GENDER_LABELS = { Male: 'Men', Female: 'Women' };

// A name search on two letters matches half the field.
const MAX_MATCHES = 25;

const STATUS_LABELS = {
  FINISHED: 'Finished',
  DNF: 'Did not finish',
  DNS: 'Did not start',
  DQ: 'Disqualified',
};

const timeOrStatus = (result) => result.finish_time || STATUS_LABELS[result.finish_status] || result.finish_status;

const shortDistance = (category) => {
  const { km, label } = readCategory(category);
  return km ? `${km} km` : label;
};

const rankOf = (rank, total) => (rank ? `${ordinal(rank)} of ${total}` : null);

function CertificateLink({ result }) {
  if (result.finish_status !== 'FINISHED') return null;
  return (
    <Link to={`/results/${result.bib}`} className="result-certificate">
      <Award size={18} aria-hidden="true" />
      Certificate<span className="sr-only"> for {result.runner_name}</span>
    </Link>
  );
}

function ResultsHeading({ children }) {
  return (
    <header className="results-head">
      <h1>Race <span className="accent-text">Results</span></h1>
      {children}
    </header>
  );
}

/** First three of a distance, overall. */
function Podium({ finishers, label }) {
  if (finishers.length === 0) return null;
  return (
    <ol className="podium" aria-label={`First three overall in the ${label}`}>
      {finishers.map(r => (
        <li key={r.bib} className={`podium-place podium-place--${r.category_rank}`}>
          <span className="podium-rank" aria-hidden="true">{r.category_rank}</span>
          <span className="podium-name">{r.runner_name}</span>
          <span className="podium-time">{timeOrStatus(r)}</span>
          <CertificateLink result={r} />
        </li>
      ))}
    </ol>
  );
}

/** First three of one prize group. */
function GroupCard({ group, finishers }) {
  const id = `group-${group.gender}-${group.age}`.replace(/\W+/g, '-').toLowerCase();
  return (
    <section className="group-card" aria-labelledby={id}>
      <h3 id={id}>{group.label}</h3>
      {finishers.length === 0 ? (
        <p className="text-muted group-empty">No finishers in this group.</p>
      ) : (
        <ol className="group-list">
          {finishers.map(r => (
            <li key={r.bib} className="group-row">
              <span className="group-rank"><span className="sr-only">Place </span>{r.age_rank}</span>
              <span className="group-who">
                <span className="result-name">{r.runner_name}</span>
                <span className="result-meta text-muted">Bib {r.bib}</span>
              </span>
              <span className="group-time">{timeOrStatus(r)}</span>
              <CertificateLink result={r} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** One runner's full result, as a search finds it. */
function ResultCard({ result: r }) {
  const { km, label } = readCategory(r.category);
  const untimed = !r.finish_time && r.finish_status === 'FINISHED';
  const pace = averagePace(r.finish_time, km);
  const speed = averageSpeed(r.finish_time, km);
  const gender = GENDER_LABELS[r.gender];
  const ranks = [
    ['Overall', rankOf(r.category_rank, r.category_total)],
    [gender, rankOf(r.gender_rank, r.gender_total)],
    [gender && r.age_group && `${gender} · ${r.age_group}`, rankOf(r.age_rank, r.age_total)],
  ].filter(([name, value]) => name && value);

  return (
    <li className="result-card">
      <div className="result-card-head">
        <h3 className="result-card-name">{r.runner_name}</h3>
        <p className="text-muted">Bib {r.bib} · {label}</p>
      </div>
      <dl className="result-card-stats">
        <div className="result-card-time">
          <dt>{untimed ? 'Result' : 'Finish time'}</dt>
          <dd>{untimed ? 'Finisher' : timeOrStatus(r)}</dd>
        </div>
        {pace && <div><dt>Pace</dt><dd>{pace} <span>min/km</span></dd></div>}
        {speed && <div><dt>Speed</dt><dd>{speed} <span>km/h</span></dd></div>}
      </dl>
      {ranks.length > 0 && (
        <dl className="result-card-ranks">
          {ranks.map(([name, value]) => (
            <div key={name}><dt>{name}</dt><dd>{value}</dd></div>
          ))}
        </dl>
      )}
      {untimed && <p className="result-card-note text-muted">This distance was not chip timed, so there is no time or rank.</p>}
      <CertificateLink result={r} />
    </li>
  );
}

export default function Results() {
  const { status, event, results } = useRaceResults();
  const [searchTerm, setSearchTerm] = useState('');
  const [chosen, setChosen] = useState(null);

  // Longest distance first, as they are flagged off. Only timed distances get
  // a tab: an untimed one has no order to show.
  const categories = useMemo(() => (
    [...new Set(results.filter(r => r.finish_time).map(r => r.category))]
      .map(name => {
        const finishers = results.filter(r => r.category === name && r.finish_status === 'FINISHED');
        // The timing partner's own total, so this agrees with "of 205" on the certificates.
        return { name, ...readCategory(name), total: finishers[0]?.category_total || finishers.length };
      })
      .sort((a, b) => (Number(b.km) || 0) - (Number(a.km) || 0))
  ), [results]);

  const eventName = event?.name || CURRENT_EVENT.name;

  if (status === 'loading') {
    return (
      <div className="section results-loading">
        <Loader size={32} className="spin" style={{ color: 'var(--color-primary-text)' }} aria-hidden="true" />
        <span className="sr-only">Loading results…</span>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="section" style={{ minHeight: '70vh' }}>
        <Seo title={`Results — ${eventName}`} description={`Official race results for ${eventName}.`} />
        <div className="container"><ResultsHeading /></div>
        <DataLoadNotice what="the results" />
      </div>
    );
  }

  // Nothing published yet. Say so plainly rather than rendering an empty table
  // that reads as "you were not in the race".
  if (results.length === 0) {
    return (
      <div className="section" style={{ minHeight: '70vh' }}>
        <Seo
          title={`Results — ${eventName}`}
          description={`Official race results for ${eventName} will be published here after the event.`}
        />
        <div className="container">
          <ResultsHeading />
          <div className="glass results-empty">
            <Clock size={44} style={{ color: 'var(--color-primary-text)', marginBottom: '20px' }} aria-hidden="true" />
            <h2>Results are not published yet</h2>
            <p className="text-muted">
              Official timings for {eventName} go up here once every finisher has been
              verified. Follow us for the announcement.
            </p>
            <Link to="/event" className="btn btn-primary">Event details</Link>
          </div>
        </div>
      </div>
    );
  }

  const active = categories.find(c => c.name === chosen) || categories[0];
  const term = searchTerm.trim().toLowerCase();
  // A search looks through every distance: a runner types their bib without
  // first checking which tab is open.
  const matches = term
    ? results.filter(r => r.runner_name.toLowerCase().includes(term) || r.bib.startsWith(term))
    : [];
  const inDistance = active ? results.filter(r => r.category === active.name && r.finish_status === 'FINISHED') : [];
  const podium = inDistance
    .filter(r => r.category_rank && r.category_rank <= 3)
    .sort((a, b) => a.category_rank - b.category_rank);
  const groups = GROUPS.map(group => ({
    group,
    finishers: inDistance
      .filter(r => r.gender === group.gender && r.age_group === group.age && r.age_rank && r.age_rank <= 3)
      .sort((a, b) => a.age_rank - b.age_rank),
  }));

  return (
    <div className="section" style={{ minHeight: '80vh' }}>
      <Seo
        title={`Results — ${eventName}`}
        description={`Official finish times, category winners and finisher certificates for ${eventName}.`}
      />
      <div className="container">
        <ResultsHeading>
          <p className="text-muted">
            {eventName}. The first three of every timed distance and category are below. Search your
            bib or name for your own time, pace and ranks, or for your 3 km or 5 km certificate.
          </p>
        </ResultsHeading>

        <div className="results-search">
          <Search size={20} aria-hidden="true" />
          <label htmlFor="results-search" className="sr-only">Find your result by bib number or name</label>
          <input
            id="results-search"
            type="search"
            placeholder="Your bib number or name"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            autoComplete="off"
            enterKeyHint="search"
          />
        </div>

        {term ? (
          <>
            <p className="results-count text-muted" role="status">
              {matches.length === 0
                ? ''
                : matches.length > MAX_MATCHES
                  ? `${matches.length} results for “${searchTerm.trim()}”. Showing the first ${MAX_MATCHES}: add more of the name, or use your bib.`
                  : `${matches.length} ${matches.length === 1 ? 'result' : 'results'} for “${searchTerm.trim()}”`}
            </p>
            {matches.length > 0 ? (
              <ul className="result-cards" aria-label="Search results">
                {matches.slice(0, MAX_MATCHES).map(r => <ResultCard key={r.bib} result={r} />)}
              </ul>
            ) : (
              <div className="results-empty glass">
                <h2>No result for “{searchTerm.trim()}”</h2>
                <p className="text-muted">
                  Check the number on your bib, or try part of your name. If you finished and
                  your result is missing, write to{' '}
                  <a href={`mailto:${ORGANISATION.email}`}>{ORGANISATION.email}</a> with your bib number.
                </p>
              </div>
            )}
          </>
        ) : !active ? (
          <p className="results-find text-muted">Search your bib or name above for your certificate.</p>
        ) : (
          <>
            <div className="results-tabs" role="group" aria-label="Distance">
              {categories.map(c => (
                <button
                  key={c.name}
                  type="button"
                  className="results-tab"
                  aria-pressed={c.name === active.name}
                  onClick={() => setChosen(c.name)}
                >
                  {shortDistance(c.name)}
                </button>
              ))}
            </div>

            <p className="results-count text-muted" role="status">
              {active.label} · {active.total} finishers
            </p>

            <h2 className="results-section-title">Overall</h2>
            <Podium finishers={podium} label={active.label} />

            <h2 className="results-section-title">By category</h2>
            <div className="group-grid">
              {groups.map(({ group, finishers }) => (
                <GroupCard key={group.label} group={group} finishers={finishers} />
              ))}
            </div>

            <p className="results-find text-muted">
              Not in the top three? Search your bib or name above for your full result.
            </p>
          </>
        )}

        <p className="results-note text-muted">
          Chip timing by Chronos. If something in your result is wrong, write to{' '}
          <a href={`mailto:${ORGANISATION.email}`}>{ORGANISATION.email}</a> with your bib number and we will check it.
        </p>
      </div>
    </div>
  );
}
