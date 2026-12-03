import { AppError } from '../../shared/errors/AppError.js';

export const TRANSITIONS = { planned: ['active', 'archived'], active: ['closed'], closed: ['archived'], archived: [] };
export const canTransition = (from, to) => TRANSITIONS[from]?.includes(to) ?? false;
export function assertTransition(from, to) {
  if (!canTransition(from, to)) throw AppError.conflict(`A ${from} session cannot become ${to}.`, 'INVALID_STATE_TRANSITION');
}
export const rangesOverlap = (a, b) => a.startDate <= b.endDate && b.startDate <= a.endDate;
const DAY = 86400000;
export function validateSessionDates({ startDate, endDate }) {
  const issues = [];
  if (endDate <= startDate) issues.push({ location: 'body', path: 'endDate', message: 'endDate must be after startDate' });
  const days = (endDate - startDate) / DAY;
  if (days > 550) issues.push({ location: 'body', path: 'endDate', message: 'A session cannot exceed 18 months' });
  if (days < 28) issues.push({ location: 'body', path: 'endDate', message: 'A session must be at least 4 weeks long' });
  if (issues.length) throw AppError.validation(issues);
}
