import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Download, ImageDown, Loader, Share2 } from 'lucide-react';
import Seo from '../components/Seo';
import DataLoadNotice from '../components/DataLoadNotice';
import { useRaceResults } from '../utils/useRaceResults';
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

const placing = (result) => (
  result.category_rank ? `${ordinal(result.category_rank)} of ${result.category_total}` : null
);

/** The certificate itself, with its buttons. */
function CertificateSheet({ result, event }) {
  const canvasRef = useRef(null);
  const [details, setDetails] = useState(null);
  const [drawn, setDrawn] = useState(false);
  const [busy, setBusy] = useState(null);
  const [problem, setProblem] = useState('');
  const shareable = useMemo(canShareFiles, []);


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
      <h1>Well run, <span className="accent-text">{result.runner_name}</span></h1>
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

/** /results/:bib — one finisher's certificate, at a link they can share. */
export default function Certificate() {
  const { bib } = useParams();
  const { status, event, results } = useRaceResults();
  const result = results.find(r => r.bib === bib && r.finish_status === 'FINISHED');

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
        {status === 'ready' && result && (
          <CertificateSheet key={result.bib} result={result} event={event} />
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
