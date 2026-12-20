import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Download, ImageDown, Loader, LockOpen, Share2 } from 'lucide-react';
import Seo from '../components/Seo';
import DataLoadNotice from '../components/DataLoadNotice';
import { useRaceResults } from '../utils/useRaceResults';
import { openCertificate } from '../utils/services/results';
import { getPublishedSponsors } from '../utils/services/sponsors';
import { resolveImageUrl } from '../utils/mediaUrl';
import {
  CERT_HEIGHT, CERT_WIDTH, certificateImage, drawCertificate, imageToPdf, ordinal, readCategory,
} from '../utils/certificate';
import { CURRENT_EVENT, ORGANISATION } from '../utils/constants';
import './Results.css';

const longDate = (iso) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', {
  weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
});

const fileName = (result, extension) => {
  const name = result.runner_name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
  return `GODA-certificate-${result.bib}-${name}.${extension}`;
};

function save(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Safari reads the file after the click returns.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

const canShareFiles = () => {
  try {
    return navigator.canShare?.({ files: [new File([''], 'certificate.jpg', { type: 'image/jpeg' })] }) === true;
  } catch {
    return false;
  }
};

// Certificates opened during this visit, so going back to the results and in
// again does not ask twice. Never stored: a shared phone forgets on reload.
const opened = new Map();

const placing = (result) => (
  result.category_rank ? `${ordinal(result.category_rank)} of ${result.category_total}` : null
);

/**
 * What everyone sees at a certificate's link: the public result line, which is
 * what "Verify at ..." on a printed certificate points to, and the question
 * that opens the certificate itself.
 */
function CertificateLock({ result, eventId, onOpen }) {
  const [digits, setDigits] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const inputRef = useRef(null);

  const askUs = (
    <>
      {' '}Write to{' '}
      <a href={`mailto:${ORGANISATION.email}?subject=Certificate%20for%20bib%20${encodeURIComponent(result.bib)}`}>{ORGANISATION.email}</a>{' '}
      with your bib and phone number and we will sort it out.
    </>
  );

  const messages = {
    wrong: (left) => `Those digits do not match bib ${result.bib}. ${left} ${left === 1 ? 'try' : 'tries'} left.`,
    too_many: () => <>Too many wrong tries for this bib. Try again in an hour.{askUs}</>,
    no_phone: () => <>We do not have a phone number for this bib.{askUs}</>,
    incomplete: () => 'Enter the last 4 digits of the phone number.',
    not_found: () => 'This result is no longer published. Reload the page.',
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    const fail = (message) => {
      setProblem(message);
      inputRef.current?.focus();
    };
    // Some people will type the whole number, with or without +91.
    if (digits.length !== 4 && digits.length < 10) {
      fail(messages.incomplete());
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      const answer = await openCertificate(eventId, result.bib, digits.slice(-4));
      if (answer?.status === 'ok' && answer.certificate) {
        onOpen(answer.certificate);
        return;
      }
      fail((messages[answer?.status] || messages.not_found)(answer?.tries_left));
    } catch (error) {
      console.error('Error opening certificate', error);
      fail('We could not check that. Check your connection and try again.');
    }
    setBusy(false);
  };

  return (
    <div className="certificate-lock glass">
      <h1>{result.runner_name}</h1>
      <p className="certificate-lock-result">
        {[`Bib ${result.bib}`, readCategory(result.category).label, result.finish_time || 'Finished', placing(result)]
          .filter(Boolean).join(' · ')}
      </p>
      <form onSubmit={onSubmit} noValidate>
        <label htmlFor="certificate-digits">Last 4 digits of your phone number</label>
        <p id="certificate-digits-help" className="text-muted">The number you registered with opens your certificate.</p>
        <div className="certificate-lock-row">
          <input
            ref={inputRef}
            id="certificate-digits"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={digits}
            onChange={(e) => { setDigits(e.target.value.replace(/\D/g, '').slice(0, 14)); setProblem(null); }}
            aria-describedby="certificate-digits-help certificate-digits-problem"
            aria-invalid={Boolean(problem)}
          />
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy
              ? <Loader size={18} className="spin" aria-hidden="true" />
              : <LockOpen size={18} aria-hidden="true" />}
            Open certificate
          </button>
        </div>
        <p id="certificate-digits-problem" className="certificate-problem" role="alert">{problem}</p>
      </form>
    </div>
  );
}

/** The certificate itself, with its buttons. Mounted only once it is opened. */
function CertificateSheet({ result, event }) {
  const canvasRef = useRef(null);
  const headingRef = useRef(null);
  const [details, setDetails] = useState(null);
  const [drawn, setDrawn] = useState(false);
  const [busy, setBusy] = useState(null);
  const [problem, setProblem] = useState('');
  const shareable = useMemo(canShareFiles, []);

  // The form that was just submitted is gone: keyboard and screen reader users
  // continue from here.
  useEffect(() => { headingRef.current?.focus({ preventScroll: true }); }, []);

  // The organisers' joint logo is the one the homepage shows as "Organised by"
  // (Admin → Content → Sponsors), so a change there changes the certificate.
  useEffect(() => {
    let live = true;
    getPublishedSponsors().then(sponsors => {
      if (!live) return;
      const organiser = sponsors.find(s => /organi[sz]ed by/i.test(s.label || ''));
      setDetails({
        eventName: event?.name || CURRENT_EVENT.name,
        place: event?.location || 'Nashik, Maharashtra',
        dateText: event?.date ? longDate(event.date) : '',
        organiser: `${ORGANISATION.name} and ${ORGANISATION.coOrganiser}`,
        organiserLogo: organiser ? resolveImageUrl(organiser.logo_url) : null,
        verifyText: `Verify at godavariexpedition.in/results/${result.bib}`,
      });
    });
    return () => { live = false; };
  }, [event, result.bib]);

  useEffect(() => {
    if (!details) return undefined;
    let live = true;
    drawCertificate(canvasRef.current, result, details).then(
      () => { if (live) setDrawn(true); },
      (error) => {
        console.error('Error drawing certificate', error);
        if (live) setProblem('The certificate did not load. Check your connection and reload the page.');
      },
    );
    return () => { live = false; };
  }, [details, result]);

  const run = (kind, action) => async () => {
    setBusy(kind);
    setProblem('');
    try {
      await action(await certificateImage(result, details));
    } catch (error) {
      // Closing the share sheet is not a failure.
      if (error?.name !== 'AbortError') {
        console.error('Error making certificate', error);
        setProblem('That did not work on this browser. Try the other button, or open this page in Chrome or Safari.');
      }
    } finally {
      setBusy(null);
    }
  };

  const onPdf = run('pdf', async (jpeg) => {
    save(await imageToPdf(jpeg, `${result.runner_name} – ${details.eventName}`), fileName(result, 'pdf'));
  });
  const onImage = run('image', async (jpeg) => save(jpeg, fileName(result, 'jpg')));
  const onShare = run('share', async (jpeg) => navigator.share({
    files: [new File([jpeg], fileName(result, 'jpg'), { type: 'image/jpeg' })],
  }));

  const ready = drawn && !busy;
  const icon = (kind, Icon) => (busy === kind
    ? <Loader size={18} className="spin" aria-hidden="true" />
    : <Icon size={18} aria-hidden="true" />);

  const { label } = readCategory(result.category);
  const summary = [
    `${result.runner_name}, bib ${result.bib}, finished the ${label}`,
    result.finish_time && `in ${result.finish_time}`,
    placing(result) && `and placed ${placing(result)}`,
  ].filter(Boolean).join(' ');

  return (
    <>
      <h1 ref={headingRef} tabIndex={-1}>Well run, <span className="accent-text">{result.runner_name}</span></h1>
      <div className="certificate-frame" aria-busy={!drawn}>
        <canvas
          ref={canvasRef}
          width={CERT_WIDTH}
          height={CERT_HEIGHT}
          className="certificate-canvas"
          role="img"
          aria-label={`Finisher certificate. ${summary}.`}
        />
        {!drawn && !problem && (
          <Loader size={32} className="spin certificate-loader" style={{ color: 'var(--color-primary-text)' }} aria-hidden="true" />
        )}
      </div>

      <div className="certificate-actions">
        <button type="button" className="btn btn-primary" onClick={onPdf} disabled={!ready}>
          {icon('pdf', Download)} Download PDF
        </button>
        <button type="button" className="btn btn-outline" onClick={onImage} disabled={!ready}>
          {icon('image', ImageDown)} Save image
        </button>
        {shareable && (
          <button type="button" className="btn btn-outline" onClick={onShare} disabled={!ready}>
            {icon('share', Share2)} Share
          </button>
        )}
      </div>
      {problem && <p className="certificate-problem" role="alert">{problem}</p>}
      <p className="results-note text-muted">
        Name or time not right? Write to{' '}
        <a href={`mailto:${ORGANISATION.email}?subject=Certificate%20for%20bib%20${encodeURIComponent(result.bib)}`}>{ORGANISATION.email}</a>{' '}
        and we will correct it here.
      </p>
    </>
  );
}

/** /results/:bib — one finisher's result, and their certificate once opened. */
export default function Certificate() {
  const { bib } = useParams();
  const { status, event, results } = useRaceResults();
  const result = results.find(r => r.bib === bib && r.finish_status === 'FINISHED');
  const [, setOpenedBib] = useState(null);
  const certificate = result && opened.get(result.bib);

  return (
    <div className="section" style={{ minHeight: '80vh' }}>
      {/* A results table is one thing to find in a search engine; a page per
          runner's name is another. */}
      <Seo
        title={result ? `${result.runner_name} — Finisher certificate` : 'Finisher certificate'}
        description="Finisher certificate, GODA Epic Trail Run."
        noIndex
      />
      <div className="container certificate-page">
        <Link to="/results" className="certificate-back">
          <ArrowLeft size={18} aria-hidden="true" /> All results
        </Link>

        {status === 'loading' && (
          <div className="results-loading">
            <Loader size={32} className="spin" style={{ color: 'var(--color-primary-text)' }} aria-hidden="true" />
            <span className="sr-only">Loading certificate…</span>
          </div>
        )}
        {status === 'error' && <DataLoadNotice what="this certificate" />}
        {status === 'ready' && certificate && (
          <CertificateSheet key={certificate.bib} result={certificate} event={event} />
        )}
        {status === 'ready' && result && !certificate && (
          <CertificateLock
            key={result.bib}
            result={result}
            eventId={event?.id || CURRENT_EVENT.slug}
            onOpen={(opening) => { opened.set(opening.bib, opening); setOpenedBib(opening.bib); }}
          />
        )}
        {status === 'ready' && !result && (
          <div className="results-empty glass">
            <h1>No certificate for bib {bib}</h1>
            <p className="text-muted">
              {results.length === 0
                ? 'Results are not published yet. Certificates open here as soon as they are.'
                : 'We have no published finish for this bib. Check the number, or search the results by name.'}
            </p>
            <Link to="/results" className="btn btn-primary">Go to results</Link>
          </div>
        )}
      </div>
    </div>
  );
}
