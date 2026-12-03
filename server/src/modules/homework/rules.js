import { AppError } from '../../shared/errors/AppError.js';
import { hasAtMost2Decimals } from '../examinations/rules.js';

export const TRANSITIONS = { draft: ['published', 'archived'], published: ['closed'], closed: [], archived: [] };
export const canTransition = (from, to) => TRANSITIONS[from]?.includes(to) ?? false;

/** Published homework may only get a better description or a LATER due date; everything else needs a new homework. */
export function validatePublishedEdit(current, patch) {
  const forbidden = Object.keys(patch).filter((k) => !['description', 'dueAt'].includes(k));
  if (forbidden.length) return `Published homework can only change its description or extend its due date (not: ${forbidden.join(', ')})`;
  if (patch.dueAt && patch.dueAt < current.dueAt) return 'The due date can only be extended after publication';
  return null;
}

export function dueState(hw, now = new Date()) {
  if (hw.status === 'draft') return 'draft';
  if (hw.status === 'closed' || hw.status === 'archived') return hw.status;
  const ms = hw.dueAt - now;
  return ms < 0 ? 'overdue' : ms < 24 * 3600000 ? 'due_soon' : 'upcoming';
}

/** Decides whether a student submission is accepted and whether it is late. */
export function submissionVerdict({ homework, existing, now = new Date(), lateAllowed = true }) {
  if (homework.status !== 'published') return { ok: false, code: 'HOMEWORK_NOT_OPEN', message: 'This homework is not open for submissions.' };
  if (existing?.status === 'graded') return { ok: false, code: 'ALREADY_GRADED', message: 'This submission has been graded and can no longer be changed.' };
  if (now > homework.dueAt) {
    if (!(homework.allowLate && lateAllowed)) return { ok: false, code: 'SUBMISSION_CLOSED', message: 'The due date has passed and late submissions are not accepted.' };
    return { ok: true, late: true };
  }
  return { ok: true, late: false };
}

export function feedbackProblem({ marks }, maxMarks) {
  if (marks === undefined || marks === null) return null;
  if (maxMarks == null) return 'This homework carries no marks';
  if (marks > maxMarks) return `Marks cannot exceed the maximum (${maxMarks})`;
  if (!hasAtMost2Decimals(marks)) return 'At most 2 decimal places';
  return null;
}
export const submissionState = (sub) => (!sub ? 'missing' : sub.status === 'graded' ? 'graded' : sub.late ? 'late' : 'submitted');
export const assertTransition = (from, to) => { if (!canTransition(from, to)) throw AppError.conflict(`Homework that is ${from} cannot become ${to}.`, 'INVALID_STATE_TRANSITION'); };
