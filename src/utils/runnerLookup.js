// Search, filters, columns and CSV rows for the Runners tab. Pure functions:
// no Supabase, no React.
//
// Rows are what list_runners() (migration 0031) returns. Which personal
// details they carry depends on the viewer's switches, given here as `access`
// (see viewerAccess.js); the database has already masked or left out
// everything that is switched off. Before 0031, rows come from 0023's
// list_registrations_basic() with `phone` / `email` set to its masked values,
// and `access` is LEGACY_ACCESS.

import { LEGACY_ACCESS } from './viewerAccess';

const STATUS_ORDER = ['PAID', 'PENDING', 'CANCELLED', 'REFUNDED'];

/** The visible last 4 digits of a masked phone ('******3210' -> '3210'), or ''. */
export function phoneLast4(masked) {
  const m = /(\d{4})$/.exec(masked || '');
  return m ? m[1] : '';
}

/** The last ten digits of a phone, for matching however it was typed. */
const digits10 = (value) => String(value || '').replace(/\D/g, '').slice(-10);

/**
 * Does the row match what was typed in the search box? Matches the name, the
 * Razorpay payment ID, the phone and -- when the viewer sees it in full -- the
 * email.
 *
 * Phone: with the full number, any run of its digits matches, and a number
 * typed with +91 or spaces matches on its last ten. With only the last 4, a
 * short entry matches within them and a full number typed in matches on its
 * last 4, since that is all the row holds.
 */
export function matchesQuery(row, query, access = LEGACY_ACCESS) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return true;
  if ((row.name || '').toLowerCase().includes(q)) return true;
  if ((row.razorpay_payment_id || '').toLowerCase().includes(q)) return true;
  if (access.email && (row.email || '').toLowerCase().includes(q)) return true;

  const compact = q.replace(/[\s+\-()]/g, '');
  if (!/^\d+$/.test(compact)) return false;

  if (access.phone) {
    const typed = compact.length > 10 ? compact.slice(-10) : compact;
    return digits10(row.phone).includes(typed);
  }
  const last4 = phoneLast4(row.phone);
  if (!last4) return false;
  return compact.length <= 4 ? last4.includes(compact) : compact.endsWith(last4);
}

export function filterRunners(rows, { query = '', category = '', status = '' } = {}, access = LEGACY_ACCESS) {
  return rows.filter((r) =>
    (!category || r.category === category)
    && (!status || r.payment_status === status)
    && matchesQuery(r, query, access));
}

/** Filter choices present in the data: categories A–Z, statuses paid first. */
export function runnerFilterOptions(rows) {
  const categories = [...new Set(rows.map((r) => r.category).filter(Boolean))].sort();
  const statuses = [...new Set(rows.map((r) => r.payment_status).filter(Boolean))].sort((a, b) => {
    const ia = STATUS_ORDER.indexOf(a);
    const ib = STATUS_ORDER.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib) || a.localeCompare(b);
  });
  return { categories, statuses };
}

/** 'YYYY-MM-DD HH:mm' in Indian time: sorts correctly in a spreadsheet. */
export function formatIst(iso) {
  if (!iso) return '';
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

/** true / false / null from has_medical_condition, as a person reads it. */
export const yesNo = (value) => (value === true ? 'Yes' : value === false ? 'No' : '');

/** Which of phone and email this viewer sees only partly, for the line above the list. */
export function hiddenNote(access = LEGACY_ACCESS) {
  const hidden = [!access.phone && 'phone', !access.email && 'email'].filter(Boolean);
  if (hidden.length === 2) return 'phone and email are partly hidden';
  if (hidden.length === 1) return `${hidden[0]} is partly hidden`;
  return '';
}

/** The search box's hint, naming only what can actually be searched. */
export function searchHint(access = LEGACY_ACCESS) {
  const parts = ['Name', access.phone ? 'phone' : 'phone last 4'];
  if (access.email) parts.push('email');
  parts.push('pay ID');
  return parts.join(', ');
}

/**
 * The extra columns this viewer has switched on, after the 13 everyone sees.
 * `value` is what the screen and the CSV show; `kind` lets the screen make a
 * number tappable.
 */
export function detailColumns(access = LEGACY_ACCESS) {
  const cols = [];
  if (access.emergency_contact) {
    cols.push(
      { key: 'emergency_contact_name', label: 'Emergency contact', value: (r) => r.emergency_contact_name },
      { key: 'emergency_contact_number', label: 'Emergency number', kind: 'tel', value: (r) => r.emergency_contact_number },
    );
  }
  if (access.medical) {
    cols.push(
      { key: 'blood_group', label: 'Blood group', value: (r) => r.blood_group },
      { key: 'has_medical_condition', label: 'Medical condition', value: (r) => yesNo(r.has_medical_condition) },
      { key: 'allergies', label: 'Allergies', value: (r) => r.allergies },
    );
  }
  if (access.age_gender) {
    cols.push(
      { key: 'age', label: 'Age on race day', short: 'Age', value: (r) => r.age },
      { key: 'gender', label: 'Gender', value: (r) => r.gender },
    );
  }
  if (access.address_club) {
    cols.push(
      { key: 'state', label: 'State', value: (r) => r.state },
      { key: 'pincode', label: 'Pincode', value: (r) => r.pincode },
      { key: 'club_name', label: 'Club', value: (r) => r.club_name },
    );
  }
  return cols;
}

/** The CSV header: the same columns as the screen, phone and email labelled by how much they show. */
export function runnerCsvHeader(access = LEGACY_ACCESS) {
  return [
    'Name', 'Category', 'Entry type', 'Group', 'Payment status', 'Amount paid', 'Coupon code',
    'Razorpay payment ID', 'Registered at (IST)', 'Bib', 'T-shirt size', 'City',
    access.phone ? 'Phone' : 'Phone (last 4)',
    access.email ? 'Email' : 'Email (masked)',
    ...(access.legacy ? [] : ['Paid in another entry']),
    ...detailColumns(access).map((c) => c.label),
  ];
}

/** Exactly the columns the database returned to this viewer, nothing more. */
export function runnerCsvRows(rows, access = LEGACY_ACCESS) {
  const extra = detailColumns(access);
  return rows.map((r) => [
    r.name, r.category, r.entry_type, r.group_name, r.payment_status, r.amount_paid,
    r.coupon_code, r.razorpay_payment_id, formatIst(r.registered_at), r.bib, r.tshirt_size,
    r.city, r.phone, r.email,
    ...(access.legacy ? [] : [r.paid_entry]),
    ...extra.map((c) => c.value(r)),
  ]);
}
