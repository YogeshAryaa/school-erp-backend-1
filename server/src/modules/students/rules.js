import { AppError } from '../../shared/errors/AppError.js';

/** Identity fingerprint used to warn about probable duplicate students (same name + date of birth). */
export const dedupeKey = ({ firstName, lastName, dateOfBirth }) =>
  `${firstName.trim().toLowerCase().replace(/\s+/g, ' ')}|${lastName.trim().toLowerCase().replace(/\s+/g, ' ')}|${new Date(dateOfBirth).toISOString().slice(0, 10)}`;

/** Only an active student can be enrolled, promoted, moved, withdrawn or transferred. Other statuses are terminal history. */
export const LIFECYCLE_ACTIONS = { active: ['enroll', 'promote', 'section_change', 'school_exit', 'withdraw'], withdrawn: ['archive'], transferred: ['archive'], graduated: ['archive'], archived: [] };
export function assertStudentCan(status, action) {
  if (!LIFECYCLE_ACTIONS[status]?.includes(action)) throw AppError.conflict(`A ${status} student cannot ${action.replace('_', ' ')}.`, 'INVALID_STATE_TRANSITION');
}

/** promoted: exactly next grade; repeated: same grade; graduated: only from grade 12. */
export function validatePromotion({ currentGrade, targetGrade, outcome }) {
  const bad = (message) => { throw AppError.validation([{ location: 'body', path: 'toClassId', message }]); };
  if (outcome === 'graduated') { if (currentGrade !== 12) bad('Only Class 12 students can graduate'); return; }
  if (targetGrade === undefined) bad('A target class is required');
  if (outcome === 'promoted' && targetGrade !== currentGrade + 1) bad(`Promotion must move to grade ${currentGrade + 1}`);
  if (outcome === 'repeated' && targetGrade !== currentGrade) bad('A repeated year must stay in the same grade');
}

export const isAgeSane = (dob, now = new Date()) => {
  const years = (now - new Date(dob)) / (365.25 * 86400000);
  return years >= 2 && years <= 25;
};

/** Medical data is stripped unless the caller holds students.medical.read. */
export function serializeStudent(s, { medical = false } = {}) {
  const o = typeof s.toObject === 'function' ? s.toObject() : { ...s };
  if (!medical) delete o.medicalAlert;
  delete o.dedupeKey;
  o.hasPhoto = Boolean(o.photoMediaId); delete o.photoMediaId;
  return o;
}

/** Scope resolution: 'all' only for school-wide grants. Narrower scopes (assigned classes, own records, linked children)
 * need data from later phases (teacher assignments, portal links) and therefore resolve to 'none' (deny by default). */
export const resolveStudentScope = (grants) => (grants.some((g) => g.scope?.type === 'school') ? 'all' : 'none');

/**
 * Student visibility for a caller's grants. 'all' for school-wide; otherwise a Mongo filter built from
 * assigned classes (sections the teacher is assigned to), explicit section/class scope refs. Own-record and
 * linked-child scopes belong to the portals (Phase H) and resolve to nothing here.
 */
export function scopeToFilter(grants, { teacherSectionIds = [] } = {}) {
  if (grants.some((g) => g.scope?.type === 'school')) return { mode: 'all' };
  const ors = [];
  for (const g of grants) {
    const t = g.scope?.type;
    if (t === 'assigned_classes' && teacherSectionIds.length) ors.push({ 'current.sectionId': { $in: teacherSectionIds } });
    if (t === 'section' && g.scope.refs?.length) ors.push({ 'current.sectionId': { $in: g.scope.refs } });
    if (t === 'class' && g.scope.refs?.length) ors.push({ 'current.classId': { $in: g.scope.refs } });
  }
  return ors.length ? { mode: 'filter', filter: ors.length === 1 ? ors[0] : { $or: ors } } : { mode: 'none' };
}
