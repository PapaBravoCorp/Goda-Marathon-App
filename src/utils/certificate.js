/**
 * Finisher certificates, drawn in the runner's own browser.
 *
 * The artwork is a ready-made picture per distance (public/images/certificate,
 * made by scripts/certificate-art/build.py); this file puts the runner's name,
 * time and rank on it and turns the result into a JPEG or a one-page PDF.
 * Nothing is generated or stored on a server, so a few hundred runners opening
 * their certificates on race night costs the database one small read each.
 */

// A4 landscape at 150 dpi. Every position below is in these units; the
// download is drawn at twice the size (300 dpi).
export const CERT_WIDTH = 1754;
export const CERT_HEIGHT = 1240;

const DISPLAY = '"Barlow Condensed", "Arial Narrow", sans-serif';
const BODY = 'Inter, Arial, sans-serif';

const INK = '#14231B';
const INK_SOFT = '#41524A';
const ORANGE = '#B9531D';
const CREAM = '#F6EFE0';
const CREAM_SOFT = '#BCCBC0';
const MARIGOLD = '#F0A63A';

const LEFT = 84;
const RIGHT = CERT_WIDTH - 62;

// Distances with their own course drawn on the certificate. Any other gets the
// calm shoreline, which claims nothing about a course.
const COURSE_ART = ['10', '15', '21'];

/** "21 Km Goda Mahayatra" → { km: "21", label: "21 km Goda Mahayatra" } */
export function readCategory(category) {
  const text = String(category || '').trim();
  const match = text.match(/^(\d+(?:\.\d+)?)\s*km\b\s*/i);
  if (!match) return { km: null, label: text };
  return { km: match[1], label: `${match[1]} km ${text.slice(match[0].length)}`.trim() };
}

/** 1 → "1st", 22 → "22nd", 113 → "113th" */
export function ordinal(n) {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${{ 1: 'st', 2: 'nd', 3: 'rd' }[n % 10] || 'th'}`;
}

// The distance the timing partner divides by. Their "21 km" is a half marathon,
// so pace and speed here agree with their result sheet to the second.
const RACE_KM = { 21: 21.0975 };
const raceKm = (km) => RACE_KM[km] || Number(km);

const seconds = (time) => {
  const parts = String(time || '').split(':').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  return parts[0] * 3600 + parts[1] * 60 + parts[2];
};

/** Minutes per kilometre over the whole distance: ("01:23:33", "21") → "3:57" */
export function averagePace(time, km) {
  const total = seconds(time);
  const distance = raceKm(km);
  if (!total || !(distance > 0)) return null;
  const perKm = Math.floor(total / distance);
  return `${Math.floor(perKm / 60)}:${String(perKm % 60).padStart(2, '0')}`;
}

/** Average speed in km/h, one decimal, cut as the timing partner cuts it: ("01:23:33", "21") → "15.1" */
export function averageSpeed(time, km) {
  const total = seconds(time);
  const distance = raceKm(km);
  if (!total || !(distance > 0)) return null;
  return (Math.floor((distance / total) * 36000) / 10).toFixed(1);
}

function loadImage(src, { crossOrigin } = {}) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${src}`));
    img.src = src;
  });
}

// Canvas text silently falls back to a system face when the web font is not
// ready, and an unused weight is never fetched by the page itself.
const loadFonts = () => Promise.all([
  '800 100px "Barlow Condensed"',
  '700 40px "Barlow Condensed"',
  '600 40px "Barlow Condensed"',
  '500 24px Inter',
  '600 24px Inter',
].map(font => document.fonts.load(font).catch(() => null)));

/** Letter-spaced text; canvas letterSpacing is missing from older Safari. */
function trackedText(ctx, text, x, y, spacing) {
  let at = x;
  for (const char of text) {
    ctx.fillText(char, at, y);
    at += ctx.measureText(char).width + spacing;
  }
  return at - spacing;
}

function write(ctx, text, x, y, { font, color, align = 'left' }) {
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.fillText(text, x, y);
  return ctx.measureText(text).width;
}

/** The largest size up to `max` at which `text` is no wider than `width`. */
function fitSize(ctx, text, weight, family, max, width) {
  ctx.font = `${weight} ${max}px ${family}`;
  return Math.min(max, Math.floor((max * width) / ctx.measureText(text).width));
}

/**
 * Draw one certificate.
 *
 * `details` is { eventName, edition, dateText, place, organiser, organiserLogo,
 * verifyText }. `scale` 1 is the on-page preview, 2 the 300 dpi download.
 */
export async function drawCertificate(canvas, result, details, { scale = 1 } = {}) {
  const { km, label } = readCategory(result.category);
  const art = COURSE_ART.includes(km) ? km : 'shoreline';

  const [background, logo] = await Promise.all([
    loadImage(`/images/certificate/${art}${scale > 1 ? '' : '-preview'}.jpg`),
    // The certificate is still whole without the logo: the organisers' names
    // are written instead.
    details.organiserLogo
      ? loadImage(details.organiserLogo, { crossOrigin: true }).catch(() => null)
      : null,
    loadFonts(),
  ]);

  canvas.width = CERT_WIDTH * scale;
  canvas.height = CERT_HEIGHT * scale;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.textBaseline = 'alphabetic';
  ctx.drawImage(background, 0, 0, CERT_WIDTH, CERT_HEIGHT);

  // ── Head line: what this is, and the bib ──
  ctx.textAlign = 'left';
  ctx.font = `700 34px ${DISPLAY}`;
  ctx.fillStyle = ORANGE;
  const after = trackedText(ctx, 'FINISHER CERTIFICATE', LEFT, 112, 5);
  ctx.fillStyle = INK;
  trackedText(ctx, details.eventName.toUpperCase(), after + 34, 112, 3);
  write(ctx, `BIB ${result.bib}`, RIGHT, 112, { font: `700 34px ${DISPLAY}`, color: INK, align: 'right' });
  ctx.fillStyle = INK;
  ctx.fillRect(LEFT, 138, RIGHT - LEFT, 3);

  // ── The name ──
  const name = result.runner_name.toUpperCase();
  const size = fitSize(ctx, name, 800, DISPLAY, 250, RIGHT - LEFT);
  // Capitals are 0.7 of the size tall; centred between the rule and the sentence.
  write(ctx, name, LEFT - size * 0.03, 290 + size * 0.35, { font: `800 ${size}px ${DISPLAY}`, color: INK });

  // ── What they did ──
  const sentence = `finished the ${label}`;
  const sentenceSize = fitSize(ctx, sentence, 700, DISPLAY, 58, 740);
  write(ctx, sentence, LEFT, 484, { font: `700 ${sentenceSize}px ${DISPLAY}`, color: ORANGE });
  write(ctx, details.place, LEFT, 530, { font: `500 25px ${BODY}`, color: INK_SOFT });
  write(ctx, details.dateText, LEFT, 566, { font: `500 25px ${BODY}`, color: INK_SOFT });

  // ── Below the waterline: the time and the rank ──
  const timed = Boolean(result.finish_time);
  if (timed) {
    write(ctx, 'Finish time', LEFT, 965, { font: `600 23px ${BODY}`, color: CREAM_SOFT });
    const timeWidth = write(ctx, result.finish_time, LEFT - 4, 1092, { font: `800 162px ${DISPLAY}`, color: MARIGOLD });
    const pace = averagePace(result.finish_time, km);
    if (pace) {
      write(ctx, pace, LEFT + timeWidth + 34, 1054, { font: `700 52px ${DISPLAY}`, color: CREAM });
      write(ctx, 'min per km', LEFT + timeWidth + 34, 1088, { font: `500 21px ${BODY}`, color: CREAM_SOFT });
    }
  } else {
    write(ctx, 'FINISHER', LEFT - 4, 1124, { font: `800 162px ${DISPLAY}`, color: MARIGOLD });
  }
  if (result.category_rank && result.category_total) {
    const rankWidth = write(ctx, ordinal(result.category_rank), LEFT, 1166, { font: `700 56px ${DISPLAY}`, color: CREAM });
    write(ctx, `of ${result.category_total} finishers`, LEFT + rankWidth + 12, 1166, { font: `600 32px ${DISPLAY}`, color: CREAM_SOFT });
  }

  // ── Who stands behind it ──
  if (logo) {
    const height = 92;
    const width = (logo.naturalWidth / logo.naturalHeight) * height;
    write(ctx, 'Organised by', RIGHT - width - 24, 1140, { font: `500 21px ${BODY}`, color: CREAM_SOFT, align: 'right' });
    ctx.drawImage(logo, RIGHT - width, 1086, width, height);
  } else {
    write(ctx, `Organised by ${details.organiser}`, RIGHT, 1140, { font: `500 21px ${BODY}`, color: CREAM_SOFT, align: 'right' });
  }
  write(ctx, details.verifyText, RIGHT, 1204, { font: `500 17px ${BODY}`, color: CREAM_SOFT, align: 'right' });
}

const toJpeg = (canvas) => new Promise((resolve, reject) => {
  canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('The browser could not make the image.'))), 'image/jpeg', 0.92);
});

/** The certificate at print size, as a JPEG blob. */
export async function certificateImage(result, details) {
  const canvas = document.createElement('canvas');
  await drawCertificate(canvas, result, details, { scale: 2 });
  const blob = await toJpeg(canvas);
  // iOS keeps a canvas's memory until it is collected; 35 MB is worth freeing now.
  canvas.width = 0;
  canvas.height = 0;
  return blob;
}

/**
 * One A4 landscape page holding one JPEG: the five objects the PDF format
 * asks for, written out by hand rather than shipping a 350 KB PDF library to
 * every runner for a single picture.
 */
export async function imageToPdf(jpeg, title) {
  const image = new Uint8Array(await jpeg.arrayBuffer());
  const encoder = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let length = 0;
  const push = (part) => {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (n, body) => { offsets[n] = length; push(`${n} 0 obj\n`); body(); push('\nendobj\n'); };

  const [w, h] = [841.89, 595.28];
  const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;
  // UTF-16 hex, so a name in any script survives in the document title.
  const hexTitle = `FEFF${Array.from({ length: title.length }, (_, i) => title.charCodeAt(i).toString(16).padStart(4, '0')).join('')}`;

  push('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  object(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  object(2, () => push('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
  object(3, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`));
  object(4, () => {
    push(`<< /Type /XObject /Subtype /Image /Width ${CERT_WIDTH * 2} /Height ${CERT_HEIGHT * 2} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>\nstream\n`);
    push(image);
    push('\nendstream');
  });
  object(5, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
  object(6, () => push(`<< /Title <${hexTitle}> >>`));

  const xref = length;
  push(`xref\n0 7\n0000000000 65535 f \n${offsets.slice(1).map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(chunks, { type: 'application/pdf' });
}
