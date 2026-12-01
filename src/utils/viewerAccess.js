// The six groups of personal details an admin can switch on for each
// view-only login (migration 0031), in the order Admin -> Team lists them and
// the Runners tab adds their columns. Pure data: no Supabase, no React.
//
//   key     the name get_runner_access() uses for it
//   column  the stats_viewers column (and set_stats_viewer_access argument)
//   fields  what list_runners() returns once it is on

export const DETAIL_GROUPS = [
  {
    key: 'phone',
    column: 'show_phone',
    label: 'Phone',
    on: 'Full number, tap to call',
    off: 'Last 4 digits only',
    fields: ['phone'],
  },
  {
    key: 'email',
    column: 'show_email',
    label: 'Email',
    on: 'Full address',
    off: 'First 2 letters + domain',
    fields: ['email'],
  },
  {
    key: 'emergency_contact',
    column: 'show_emergency_contact',
    label: 'Emergency contact',
    on: 'Name and number',
    off: 'Hidden',
    fields: ['emergency_contact_name', 'emergency_contact_number'],
  },
  {
    key: 'medical',
    column: 'show_medical',
    label: 'Blood group & medical',
    on: 'Blood group, medical condition (yes/no), allergies',
    off: 'Hidden',
    caution: 'The privacy policy shares these with the race-day medical team only.',
    fields: ['blood_group', 'has_medical_condition', 'allergies'],
  },
  {
    key: 'age_gender',
    column: 'show_age_gender',
    label: 'Age & gender',
    on: 'Age on race day and gender. Never the date of birth',
    off: 'Hidden',
    fields: ['age', 'gender'],
  },
  {
    key: 'address_club',
    column: 'show_address_club',
    label: 'Address & club',
    on: 'State, pincode, running club',
    off: 'Hidden',
    fields: ['state', 'pincode', 'club_name'],
  },
];

/**
 * What a viewer sees before migration 0031 is applied: 0023's masked list,
 * nothing switched on. Also the safe default while access is unknown.
 */
export const LEGACY_ACCESS = Object.freeze({
  role: 'viewer',
  legacy: true,
  phone: false,
  email: false,
  emergency_contact: false,
  medical: false,
  age_gender: false,
  address_club: false,
});

/** get_runner_access()'s answer, with anything missing treated as off. */
export function normaliseAccess(raw) {
  const access = { ...LEGACY_ACCESS, legacy: false, role: raw?.role === 'admin' ? 'admin' : 'viewer' };
  for (const g of DETAIL_GROUPS) access[g.key] = raw?.[g.key] === true;
  return access;
}

/** How many of the six groups are switched on for a stats_viewers row. */
export const countSwitchedOn = (viewer) =>
  DETAIL_GROUPS.filter((g) => viewer?.[g.column] === true).length;
