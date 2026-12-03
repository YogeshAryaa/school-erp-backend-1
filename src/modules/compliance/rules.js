// Pure rules for UDISE+ / APAAR compliance tracking. IDs are checked for FORMAT only: this system never contacts the national
// registries, so a well-formed number is not proof that it is registered. Staff confirm that on the official portal.

export const APAAR_STATUSES = ['not_started', 'consent_pending', 'submitted', 'generated', 'rejected', 'consent_withdrawn'];
export const APAAR_TRANSITIONS = {
  not_started: ['consent_pending', 'submitted', 'generated'], consent_pending: ['submitted', 'generated', 'not_started', 'consent_withdrawn'],
  submitted: ['generated', 'rejected', 'consent_withdrawn'], generated: ['consent_withdrawn'], rejected: ['consent_pending', 'submitted', 'not_started'], consent_withdrawn: ['consent_pending'],
};
export const SOCIAL_CATEGORIES = ['general', 'sc', 'st', 'obc'];
export const RELIGIONS = ['hindu', 'muslim', 'christian', 'sikh', 'buddhist', 'jain', 'parsi', 'other', 'none_stated'];
export const CWSN_TYPES = ['blindness', 'low_vision', 'hearing_impairment', 'speech_language', 'locomotor', 'intellectual', 'specific_learning', 'autism_spectrum', 'cerebral_palsy', 'multiple', 'mental_illness', 'chronic_neurological', 'muscular_dystrophy', 'thalassemia', 'hemophilia', 'sickle_cell', 'acid_attack', 'parkinsons', 'dwarfism', 'leprosy_cured', 'multiple_sclerosis'];
export const SUBMISSION_STATUSES = ['draft', 'validated', 'submitted', 'accepted', 'rejected'];
export const SUBMISSION_TRANSITIONS = { draft: ['validated'], validated: ['draft', 'validated', 'submitted'], submitted: ['accepted', 'rejected'], accepted: [], rejected: ['draft'] };
export const CONSENT_KINDS = ['apaar'];
export const CONSENT_MODES = ['paper_form', 'digital', 'in_person_recorded'];

export const normaliseId = (v) => String(v ?? '').replace(/[\s-]/g, '');
export const APAAR_RE = /^\d{12}$/; export const PEN_RE = /^\d{11}$/;
export const apaarProblem = (v) => (APAAR_RE.test(normaliseId(v)) ? null : 'APAAR ID must be exactly 12 digits');
export const penProblem = (v) => (PEN_RE.test(normaliseId(v)) ? null : 'PEN must be exactly 11 digits');
export const canMoveApaar = (from, to) => (APAAR_TRANSITIONS[from] ?? []).includes(to);
export const canMoveSubmission = (from, to) => (SUBMISSION_TRANSITIONS[from] ?? []).includes(to);

/** Current consent = the most recent record (records are append-only history). */
export const currentConsent = (consents) => [...consents].sort((a, b) => new Date(b.recordedAt) - new Date(a.recordedAt))[0] ?? null;
export const consentGranted = (consents) => currentConsent(consents)?.status === 'granted';

/** Problems with a requested APAAR change, given the current record and the student's consents. Returns [{ path, message }]. */
export function apaarChangeProblems(current, change, consents) {
  const out = []; const from = current?.status ?? 'not_started'; const to = change.status ?? from;
  if (change.status && change.status !== from && !canMoveApaar(from, change.status)) out.push({ path: 'apaar.status', message: `APAAR status cannot go from ${from} to ${change.status}` });
  if (change.id !== undefined && change.id !== null && change.id !== '') { const p = apaarProblem(change.id); if (p) out.push({ path: 'apaar.id', message: p }); }
  if (['submitted', 'generated'].includes(to) && !consentGranted(consents)) out.push({ path: 'apaar.status', message: 'Parent/guardian consent must be recorded before an APAAR is requested or marked generated' });
  if (to === 'generated' && !(change.id || current?.id)) out.push({ path: 'apaar.id', message: 'Enter the 12-digit APAAR ID when marking it generated' });
  return out;
}

const age = (dob, on) => { let a = on.getUTCFullYear() - dob.getUTCFullYear(); const m = on.getUTCMonth() - dob.getUTCMonth(); if (m < 0 || (m === 0 && on.getUTCDate() < dob.getUTCDate())) a -= 1; return a; };

/**
 * Data-quality problems for one student's UDISE+ / APAAR record. severity 'error' blocks a submission; 'warning' does not.
 * student: Student document fields; rec: StudentCompliance (may be null); consents: that student's consent records.
 */
export function studentProblems(student, rec, consents = [], now = new Date()) {
  const out = []; const add = (severity, code, field, message) => out.push({ severity, code, field, message });
  const r = rec ?? {};
  if (!student.dateOfBirth) add('error', 'DOB_MISSING', 'dateOfBirth', 'Date of birth is missing');
  else { const a = age(new Date(student.dateOfBirth), now); if (a < 2 || a > 25) add('error', 'DOB_IMPLAUSIBLE', 'dateOfBirth', `Date of birth gives an age of ${a}, which is unlikely for a school student`); }
  if (!student.gender) add('error', 'GENDER_MISSING', 'gender', 'Gender is missing');
  if (!r.socialCategory) add('error', 'CATEGORY_MISSING', 'socialCategory', 'Social category is missing');
  if (!r.religion) add('error', 'RELIGION_MISSING', 'religion', 'Religion is missing (choose "none_stated" if the family declines)');
  if (!r.motherTongue) add('warning', 'MOTHER_TONGUE_MISSING', 'motherTongue', 'Mother tongue is missing');
  const pin = student.address?.pincode; if (!pin) add('warning', 'PINCODE_MISSING', 'address.pincode', 'Address pincode is missing'); else if (!/^\d{6}$/.test(pin)) add('error', 'PINCODE_INVALID', 'address.pincode', 'Pincode must be 6 digits');
  if (r.cwsn?.is && !(r.cwsn.types?.length)) add('error', 'CWSN_TYPE_MISSING', 'cwsn.types', 'Marked as a child with special needs, but no disability type is given');
  if (!r.cwsn?.is && r.cwsn?.types?.length) add('error', 'CWSN_FLAG_MISSING', 'cwsn.is', 'A disability type is given but the child is not marked as a child with special needs');
  const apaar = r.apaar ?? {}; const status = apaar.status ?? 'not_started';
  if (apaar.id && apaarProblem(apaar.id)) add('error', 'APAAR_FORMAT', 'apaar.id', apaarProblem(apaar.id));
  if (status === 'generated' && !apaar.id) add('error', 'APAAR_ID_MISSING', 'apaar.id', 'APAAR is marked generated but no ID is stored');
  if (status === 'not_started' || status === 'consent_pending') add('warning', 'APAAR_PENDING', 'apaar.status', status === 'not_started' ? 'APAAR has not been started' : 'APAAR is waiting for parent consent');
  if (status === 'rejected') add('warning', 'APAAR_REJECTED', 'apaar.status', 'APAAR request was rejected; correct the details and resubmit');
  if (apaar.id && currentConsent(consents)?.status === 'withdrawn') add('warning', 'CONSENT_WITHDRAWN', 'apaar', 'Consent was withdrawn but an APAAR ID is stored. Follow the school procedure for withdrawal');
  if (r.pen?.number && penProblem(r.pen.number)) add('error', 'PEN_FORMAT', 'pen.number', penProblem(r.pen.number));
  if (!r.pen?.number) add('warning', 'PEN_MISSING', 'pen.number', 'PEN is missing');
  return out;
}
export const hasErrors = (problems) => problems.some((p) => p.severity === 'error');

/** Duplicate values across students: returns Map(value -> [studentKey,...]) for values that appear more than once. */
export function duplicates(entries) {
  const seen = new Map();
  for (const { key, value } of entries) { if (!value) continue; const v = normaliseId(value); if (!seen.has(v)) seen.set(v, []); seen.get(v).push(key); }
  return new Map([...seen].filter(([, keys]) => keys.length > 1));
}

/** One import row ({ admissionNumber, apaarId?, penNumber? }) -> normalised ids and problems. */
export function importRowProblems(row) {
  const out = []; const apaarId = row.apaarId ? normaliseId(row.apaarId) : undefined; const penNumber = row.penNumber ? normaliseId(row.penNumber) : undefined;
  if (!row.admissionNumber) out.push({ field: 'admissionNumber', message: 'Admission number is required' });
  if (!apaarId && !penNumber) out.push({ field: 'apaarId', message: 'Give an APAAR ID, a PEN, or both' });
  if (apaarId && apaarProblem(apaarId)) out.push({ field: 'apaarId', message: apaarProblem(apaarId) });
  if (penNumber && penProblem(penNumber)) out.push({ field: 'penNumber', message: penProblem(penNumber) });
  return { apaarId, penNumber, problems: out };
}

export const readiness = (problemsList) => {
  const total = problemsList.length; const withErrors = problemsList.filter(hasErrors).length;
  return { students: total, withErrors, ready: total - withErrors, readyPercent: total ? Math.round(((total - withErrors) / total) * 1000) / 10 : 0 };
};

export const EXPORT_COLUMNS = ['admission_number', 'student_name', 'date_of_birth', 'gender', 'class', 'section', 'social_category', 'religion', 'mother_tongue', 'is_bpl', 'is_ews', 'is_minority', 'cwsn', 'cwsn_types', 'apaar_id', 'apaar_status', 'pen', 'pincode'];
const yn = (b) => (b === true ? 'Yes' : b === false ? 'No' : '');
export function exportRow(student, rec, { className = '', sectionName = '' } = {}) {
  const r = rec ?? {};
  return [student.admissionNumber, [student.firstName, student.middleName, student.lastName].filter(Boolean).join(' '), student.dateOfBirth ? new Date(student.dateOfBirth).toISOString().slice(0, 10) : '', student.gender ?? '', className, sectionName,
    r.socialCategory ?? '', r.religion ?? '', r.motherTongue ?? '', yn(r.isBpl), yn(r.isEws), yn(r.isMinority), yn(r.cwsn?.is), (r.cwsn?.types ?? []).join('; '), r.apaar?.id ?? '', r.apaar?.status ?? 'not_started', r.pen?.number ?? '', student.address?.pincode ?? ''];
}
