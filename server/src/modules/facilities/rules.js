export const WO_TRANSITIONS = {
  reported: ['triaged', 'cancelled'], triaged: ['assigned', 'cancelled'], assigned: ['assigned', 'inProgress', 'cancelled'], inProgress: ['awaitingParts', 'completed', 'cancelled'],
  awaitingParts: ['inProgress', 'cancelled'], completed: ['verified', 'inProgress'], verified: [], cancelled: [],
};
export const canMoveOrder = (from, to) => WO_TRANSITIONS[from]?.includes(to) ?? false;
/** Verification policy: safety-critical or high/critical work is always verified by someone else; ordinary work only when the school asks. */
export const needsVerification = ({ safetyCritical, priority }, verifyAll = false) => Boolean(safetyCritical) || ['high', 'critical'].includes(priority) || verifyAll;
export const STOCK_SIGN = { receive: 1, return: 1, adjust_up: 1, issue: -1, adjust_down: -1, write_off: -1 };
export const NEEDS_REASON = ['adjust_up', 'adjust_down', 'write_off'];
/** Stock may never go negative: the guard that the atomic update applies. */
export const stockDelta = (type, quantity) => STOCK_SIGN[type] * quantity;
export const wouldGoNegative = (stock, type, quantity) => stock + stockDelta(type, quantity) < 0;
export const isLowStock = (i) => i.stock <= i.reorderLevel;
/** The checklist decides the state: any failed item can never be "passed". */
export const checkOutcome = (checklist) => (checklist.some((c) => !c.ok) ? 'failed' : 'submitted');
export const canReviewAs = (hasFailures, outcome) => (hasFailures ? ['failed', 'correctiveActionRequired'].includes(outcome) : ['passed', 'failed', 'correctiveActionRequired'].includes(outcome));
/** Work-order visibility: school-wide sees all; supervisors their reports' orders plus the unassigned triage queue; everyone their own requests. */
export function buildOrderFilter(grants, ctx) {
  if (grants.some((g) => g.scope?.type === 'school')) return { mode: 'all' };
  const ors = [{ reportedBy: ctx.userId }];
  if (ctx.meId) ors.push({ assignedTechnicianId: ctx.meId });
  if (grants.some((g) => g.scope?.type === 'assigned_records') && ctx.meId) ors.push({ assignedTechnicianId: { $in: ctx.reportIds } }, { assignedTechnicianId: null, status: { $in: ['reported', 'triaged'] } });
  return { mode: 'filter', filter: { $or: ors } };
}
