import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Award, Clock, Loader, Search } from 'lucide-react';
import Seo from '../components/Seo';
import DataLoadNotice from '../components/DataLoadNotice';
import { useRaceResults } from '../utils/useRaceResults';
import { readCategory } from '../utils/certificate';
import { CURRENT_EVENT, ORGANISATION } from '../utils/constants';
import './Results.css';

/**
 * Race results.
 *
 * Results are a factual record that runners cite, so this page shows only what
 * the timing partner issued (race_results, migration 0037), only once an
 * organiser publishes it, and only what the Privacy Policy says results show.
 * Every finisher has a link to their certificate, which asks for the last 4
 * digits of the runner's phone number (migration 0039).
 */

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

export default function Results() {
  const { status, event, results } = useRaceResults();
  const [searchTerm, setSearchTerm] = useState('');
  const [chosen, setChosen] = useState(null);

  // Longest distance first, as they are flagged off.
  const categories = useMemo(() => (
    [...new Set(results.map(r => r.category))]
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
  const shown = term
    ? results.filter(r => r.runner_name.toLowerCase().includes(term) || r.bib.startsWith(term))
    : results.filter(r => r.category === active.name);
  const podium = term ? [] : shown.filter(r => r.category_rank && r.category_rank <= 3);
  const rest = shown.filter(r => !podium.includes(r));

  return (
    <div className="section" style={{ minHeight: '80vh' }}>
      <Seo
        title={`Results — ${eventName}`}
        description={`Official finish times, rankings and finisher certificates for ${eventName}.`}
      />
      <div className="container">
        <ResultsHeading>
          <p className="text-muted">
            {eventName}. Find your name or bib. Your certificate opens with the last 4 digits of the
            phone number you registered with.
          </p>
        </ResultsHeading>

        <div className="results-search">
          <Search size={20} aria-hidden="true" />
          <label htmlFor="results-search" className="sr-only">Search by bib number or name</label>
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

        {!term && (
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
        )}

        <p className="results-count text-muted" role="status">
          {term
            ? `${shown.length} ${shown.length === 1 ? 'result' : 'results'} for “${searchTerm.trim()}”`
            : `${active.label} · ${active.total} finishers`}
        </p>

        {podium.length > 0 && (
          <ol className="podium" aria-label={`First three in the ${active.label}`}>
            {podium.map(r => (
              <li key={r.bib} className={`podium-place podium-place--${r.category_rank}`}>
                <span className="podium-rank" aria-hidden="true">{r.category_rank}</span>
                <span className="podium-name">{r.runner_name}</span>
                <span className="podium-time">{timeOrStatus(r)}</span>
                <CertificateLink result={r} />
              </li>
            ))}
          </ol>
        )}

        {shown.length > 0 ? rest.length > 0 && (
          <ul className="result-list" aria-label={term ? 'Search results' : active.label}>
            {rest.map(r => (
              <li key={r.bib} className="result-row">
                <span className="result-rank">
                  <span className="sr-only">Rank </span>{r.category_rank ?? '—'}
                </span>
                <span className="result-who">
                  <span className="result-name">{r.runner_name}</span>
                  <span className="result-meta text-muted">
                    Bib {r.bib}{term ? ` · ${shortDistance(r.category)}` : ''}
                  </span>
                </span>
                <span className={r.finish_time ? 'result-time' : 'result-time result-time--status'}>{timeOrStatus(r)}</span>
                <CertificateLink result={r} />
              </li>
            ))}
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

        <p className="results-note text-muted">
          Chip timing by Chronos. If something in your result is wrong, write to{' '}
          <a href={`mailto:${ORGANISATION.email}`}>{ORGANISATION.email}</a> with your bib number and we will check it.
        </p>
      </div>
    </div>
  );
}
