import { AppError } from '../../shared/errors/AppError.js';

export const STATUS_TRANSITIONS = {
  active: ['suspended', 'resigned', 'terminated'],
  suspended: ['active', 'resigned', 'terminated'],
  resigned: ['active', 'exited', 'terminated'], // 'active' = resignation withdrawn
  terminated: ['exited'],
  exited: [],
};
export const canChangeStatus = (from, to) => STATUS_TRANSITIONS[from]?.includes(to) ?? false;
export function assertStatusChange(from, to) {
  if (!canChangeStatus(from, to)) throw AppError.conflict(`Employment status cannot change from ${from} to ${to}.`, 'INVALID_STATE_TRANSITION');
}
/** Policy: login stays enabled while active or serving notice (resigned); it is removed on suspension, termination and exit. */
export const statusAllowsAccess = (status) => ['active', 'resigned'].includes(status);

const OPEN_END = new Date('9999-12-31T00:00:00Z');
export const contractsOverlap = (a, b) => a.startDate <= (b.endDate ?? OPEN_END) && b.startDate <= (a.endDate ?? OPEN_END);

const NEEDS_END = ['probation', 'fixed_term', 'contract', 'substitute'];
export function validateContractShape({ type, startDate, endDate }) {
  const bad = (path, message) => { throw AppError.validation([{ location: 'body', path, message }]); };
  if (type === 'permanent' && endDate) bad('endDate', 'A permanent contract has no end date');
  if (NEEDS_END.includes(type) && !endDate) bad('endDate', `A ${type.replace('_', ' ')} contract needs an end date`);
  if (endDate && endDate <= startDate) bad('endDate', 'endDate must be after startDate');
}

/** Effective credential state: a verified credential past its expiry is reported as expired. */
export function credentialState(c, today = new Date()) {
  if (c.status === 'verified' && c.expiresOn && c.expiresOn < today) return 'expired';
  return c.status;
}
export const expiresWithin = (c, days, today = new Date()) => Boolean(c.expiresOn) && c.expiresOn >= today && c.expiresOn <= new Date(today.getTime() + days * 86400000);

/** Staff visibility: school-wide, own department(s) (scope.refs), or own record only. Everything else is denied. */
export function scopeToStaffFilter(grants, actorId, ownStaffId) {
  if (grants.some((g) => g.scope?.type === 'school')) return { mode: 'all' };
  const ors = [];
  for (const g of grants) {
    if (g.scope?.type === 'department' && g.scope.refs?.length) ors.push({ departmentId: { $in: g.scope.refs } });
    if (g.scope?.type === 'own_records' && actorId) ors.push({ userId: actorId });
    if (g.scope?.type === 'assigned_records' && ownStaffId) ors.push({ supervisorId: ownStaffId }); // direct reports
  }
  return ors.length ? { mode: 'filter', filter: ors.length === 1 ? ors[0] : { $or: ors } } : { mode: 'none' };
}

/** Walks up the supervisor chain via `getSupervisorId`; true if `staffId` would end up supervising itself. */
export async function wouldCreateCycle(staffId, newSupervisorId, getSupervisorId, maxDepth = 25) {
  let cur = String(newSupervisorId);
  for (let i = 0; i < maxDepth && cur; i++) {
    if (cur === String(staffId)) return true;
    const next = await getSupervisorId(cur);
    cur = next ? String(next) : null;
  }
  return false;
}
