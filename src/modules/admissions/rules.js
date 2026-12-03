import { AppError } from '../../shared/errors/AppError.js';

export const TRANSITIONS = {
  submitted: ['under_review', 'rejected', 'withdrawn'],
  under_review: ['documents_requested', 'accepted', 'rejected', 'withdrawn'],
  documents_requested: ['under_review', 'rejected', 'withdrawn'],
  accepted: ['enrolling', 'withdrawn'],
  enrolling: ['enrolled'],
  enrolled: [], rejected: [], withdrawn: [],
};
export const EDITABLE_STATUSES = ['submitted', 'under_review', 'documents_requested'];
export const canTransition = (from, to) => TRANSITIONS[from]?.includes(to) ?? false;
export function assertTransition(from, to) {
  if (!canTransition(from, to)) throw AppError.conflict(`An application that is ${from} cannot become ${to}.`, 'INVALID_STATE_TRANSITION');
}

const RANK = { verified: 3, uploaded: 2, rejected: 1, missing: 0 };
/** Best status per required document code (verified > uploaded > rejected > missing). */
export function checklistStatus(required, docs) {
  return required.map((r) => {
    const best = docs.filter((d) => d.category === r.code).reduce((acc, d) => (RANK[d.status] > RANK[acc] ? d.status : acc), 'missing');
    return { code: r.code, label: r.label, mandatory: r.mandatory, status: best };
  });
}
export const readyForAcceptance = (checklist) => checklist.filter((c) => c.mandatory).every((c) => c.status === 'verified');
export const missingMandatory = (checklist) => checklist.filter((c) => c.mandatory && c.status !== 'verified').map((c) => c.code);
