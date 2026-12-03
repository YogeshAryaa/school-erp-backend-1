/** Whole days late, counting only the days the library is open. `openDays` is the set of YYYY-MM-DD working days in the late window. */
export function overdueWorkingDays(dueYmd, returnYmd, openDays) {
  if (returnYmd <= dueYmd) return 0;
  return [...openDays].filter((d) => d > dueYmd && d <= returnYmd).length;
}
/** Fine in paise, never above the replacement cost of the book when that is known. */
export function overdueFine(days, perDayMinor, priceMinor) { const raw = days * perDayMinor; return priceMinor ? Math.min(raw, priceMinor) : raw; }
export const loanLimit = (type, s) => (type === 'student' ? s.maxLoansStudent ?? 2 : s.maxLoansStaff ?? 5);
export const loanDays = (type, s) => (type === 'student' ? s.loanDaysStudent ?? 14 : s.loanDaysStaff ?? 30);
/** Why a borrower cannot take another book (null = may borrow). */
export function borrowBlocker({ openLoans, overdueLoans, pendingFines }, type, s) {
  if (openLoans >= loanLimit(type, s)) return { code: 'LOAN_LIMIT', message: `The limit of ${loanLimit(type, s)} books at a time has been reached.` };
  if (overdueLoans > 0) return { code: 'HAS_OVERDUE', message: 'The borrower has overdue books to return first.' };
  if (pendingFines > 0 && (s.blockOnPendingFines ?? true)) return { code: 'PENDING_FINES', message: 'The borrower has unpaid library fines.' };
  return null;
}
/** A loan can be renewed while it is on time, within the renewal limit. */
export function renewBlocker(loan, now, s) {
  if (!['issued'].includes(loan.status)) return { code: 'NOT_RENEWABLE', message: 'Only a book that is out and not overdue can be renewed.' };
  if (loan.dueAt < now) return { code: 'ALREADY_OVERDUE', message: 'An overdue book cannot be renewed. Return it first.' };
  if (loan.renewals >= (s.maxRenewals ?? 2)) return { code: 'RENEWAL_LIMIT', message: 'The renewal limit has been reached.' };
  return null;
}
export const FINE_TRANSITIONS = { pending: ['paid', 'waived'], paid: [], waived: [] };
export const canMoveFine = (a, b) => FINE_TRANSITIONS[a]?.includes(b) ?? false;
