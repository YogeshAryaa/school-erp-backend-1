export const APP_TRANSITIONS = { received: ['screening', 'rejected', 'withdrawn'], screening: ['interview', 'rejected', 'withdrawn'], interview: ['offered', 'rejected', 'withdrawn'], offered: ['hired', 'rejected', 'withdrawn'], hired: [], rejected: [], withdrawn: [] };
export const canMoveApp = (a, b) => APP_TRANSITIONS[a]?.includes(b) ?? false;
/** An offer needs at least one completed interview with a positive or undecided recommendation, and no "reject" recommendation. */
export function offerBlocker(interviews) {
  const done = interviews.filter((i) => i.result);
  if (!done.length) return 'At least one interview must be completed before an offer.';
  if (done.some((i) => i.result === 'reject')) return 'An interviewer recommended rejecting this candidate.';
  return null;
}
export const vacancyFull = (v) => v.filledCount >= v.openings;
export const DEFAULT_ONBOARDING = [
  { code: 'documents', label: 'Identity and qualification documents collected' }, { code: 'contract', label: 'Contract signed' }, { code: 'credentials', label: 'Credentials verified (where the role needs them)' },
  { code: 'login', label: 'Login created and role assigned' }, { code: 'id_card', label: 'ID card and keys issued' }, { code: 'orientation', label: 'Orientation completed' }, { code: 'policies', label: 'Safeguarding and conduct policies acknowledged' }, { code: 'salary_setup', label: 'Salary plan assigned', required: false },
];
export const onboardingProblem = (checklist) => { const open = checklist.filter((c) => c.required !== false && !c.done); return open.length ? `${open.length} required item(s) are not done: ${open.map((c) => c.label).join('; ')}` : null; };
export const DEFAULT_CLEARANCE = [
  { code: 'handover', label: 'Work handed over to a named colleague' }, { code: 'keys_id', label: 'Keys, ID card and equipment returned' }, { code: 'library', label: 'Library books returned and fines settled' }, { code: 'dues', label: 'Advances and dues settled' }, { code: 'it', label: 'Accounts and access reviewed' },
];
export const EXIT_TRANSITIONS = { initiated: ['clearancePending', 'cancelled'], clearancePending: ['approved', 'cancelled'], approved: ['completed', 'cancelled'], completed: [], cancelled: [] };
export const canMoveExit = (a, b) => EXIT_TRANSITIONS[a]?.includes(b) ?? false;
/** Everything that stops an exit being approved: unchecked clearance items and things the system can see are still outstanding. */
export function exitBlockers({ clearanceItems, openLoans = 0, assetsHeld = 0, pendingClaims = 0, pendingFines = 0, openTasks = 0 }) {
  const b = [];
  const open = clearanceItems.filter((c) => !c.cleared); if (open.length) b.push(`${open.length} clearance item(s) not signed off`);
  if (openLoans) b.push(`${openLoans} library book(s) still out`); if (pendingFines) b.push('unpaid library fines'); if (assetsHeld) b.push(`${assetsHeld} asset(s) still assigned`);
  if (pendingClaims) b.push(`${pendingClaims} reimbursement claim(s) awaiting decision or payment`); if (openTasks) b.push(`${openTasks} open task(s) assigned`);
  return b;
}
export const REVIEW_TRANSITIONS = { draft: ['submitted'], submitted: ['acknowledged'], acknowledged: [] };
export const trainingStatus = (t, today, soonDays = 30) => (!t.expiresAt ? 'no_expiry' : t.expiresAt < today ? 'expired' : (t.expiresAt - today) / 86400000 <= soonDays ? 'expiring_soon' : 'valid');
