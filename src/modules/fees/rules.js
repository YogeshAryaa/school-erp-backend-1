import { AppError } from '../../shared/errors/AppError.js';

/** Splits an integer amount by basis points (sum 10000) with the remainder on the LAST part, so parts always sum exactly. */
export function splitAmount(amountPaise, bps) {
  const parts = bps.map((b) => Math.floor((amountPaise * b) / 10000));
  parts[parts.length - 1] += amountPaise - parts.reduce((a, b) => a + b, 0);
  return parts;
}
export const installmentsValid = (installments) => installments.length >= 1 && installments.reduce((a, i) => a + i.percentBp, 0) === 10000;

/**
 * Pure. Builds the amounts of one installment invoice. items: [{categoryId, name, amountPaise}]; bps: installment shares;
 * concessions: approved [{ type: 'percent'|'flat', percentBp, flatPaise, categoryId|null, name }].
 * Percent concessions apply to matching lines; flat concessions are split across installments like the fees. Capped at the subtotal.
 */
export function computeInvoiceAmounts({ items, bps, index, concessions = [] }) {
  const lines = items.map((it) => ({ categoryId: it.categoryId, name: it.name, amountPaise: splitAmount(it.amountPaise, bps)[index] })).filter((l) => l.amountPaise > 0);
  const subtotalPaise = lines.reduce((a, l) => a + l.amountPaise, 0);
  let concessionPaise = 0; const applied = [];
  for (const c of concessions) {
    let amt = 0;
    if (c.type === 'percent') amt = lines.filter((l) => !c.categoryId || String(l.categoryId) === String(c.categoryId)).reduce((a, l) => a + Math.floor((l.amountPaise * c.percentBp) / 10000), 0);
    else amt = splitAmount(c.flatPaise, bps)[index];
    amt = Math.min(amt, subtotalPaise - concessionPaise);
    if (amt > 0) { concessionPaise += amt; applied.push({ name: c.name, amountPaise: amt }); }
  }
  return { lines, subtotalPaise, concessionPaise, concessionLines: applied, totalPaise: subtotalPaise - concessionPaise };
}

export const invoiceBalance = (inv) => inv.totalPaise - inv.paidPaise;
/** Derived state: stored status is only issued|void; paid/partially_paid/overdue follow from the numbers and the date. */
export function invoiceState(inv, today = new Date()) {
  if (inv.status === 'void') return 'void';
  const bal = invoiceBalance(inv);
  if (bal <= 0) return 'paid';
  if (inv.dueDate < today) return 'overdue';
  return inv.paidPaise > 0 ? 'partially_paid' : 'issued';
}
export const daysOverdue = (inv, today) => Math.max(0, Math.floor((today - inv.dueDate) / 86400000));

/** Validates a requested set of allocations against payment and invoices. Returns problems (empty = ok). */
export function validateAllocations(allocations, { unallocatedPaise, invoices }) {
  const problems = []; const seen = new Set(); let sum = 0;
  allocations.forEach((a, i) => {
    const inv = invoices.get(String(a.invoiceId));
    if (seen.has(String(a.invoiceId))) problems.push({ index: i, message: 'Duplicate invoice in allocations' }); seen.add(String(a.invoiceId));
    if (!inv) problems.push({ index: i, message: 'Invoice not found for this student' });
    else if (inv.status === 'void') problems.push({ index: i, message: 'Invoice is void' });
    else if (a.amountPaise > invoiceBalance(inv)) problems.push({ index: i, message: 'Allocation exceeds the invoice balance' });
    sum += a.amountPaise;
  });
  if (sum > unallocatedPaise) problems.push({ index: -1, message: 'Allocations exceed the unallocated payment amount' });
  return problems;
}

/**
 * Plans a refund of `amount`: take from the unallocated part of the payment first, then reverse allocations newest-first.
 * allocations: [{ _id, netPaise, createdAt }]. Returns { fromUnallocated, reversals: [{allocationId, amountPaise}] } or throws.
 */
export function planRefund({ amountPaise, unallocatedPaise, allocations }) {
  let remaining = amountPaise; const fromUnallocated = Math.min(remaining, unallocatedPaise); remaining -= fromUnallocated;
  const reversals = [];
  for (const a of [...allocations].sort((x, y) => y.createdAt - x.createdAt)) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, a.netPaise);
    if (take > 0) { reversals.push({ allocationId: a._id, amountPaise: take }); remaining -= take; }
  }
  if (remaining > 0) throw AppError.conflict('The refund exceeds what can be refunded from this payment.', 'REFUND_EXCEEDS_PAYMENT');
  return { fromUnallocated, reversals };
}

export const refundableRemaining = (p) => p.amountPaise - p.refundedPaise - p.refundReservedPaise;
export const PAYMENT_TRANSITIONS = { created: ['pending', 'captured', 'failed', 'under_review'], pending: ['captured', 'failed', 'under_review'], captured: [], failed: [], under_review: [] };
export const paymentStatusFor = (p) => (p.status === 'captured' && p.refundedPaise > 0 ? (p.refundedPaise >= p.amountPaise ? 'refunded' : 'partially_refunded') : p.status);

export const AGING_BUCKETS = ['current', '1-30', '31-60', '61-90', '90+'];
export const agingBucket = (daysOverdue) => (daysOverdue <= 0 ? 'current' : daysOverdue <= 30 ? '1-30' : daysOverdue <= 60 ? '31-60' : daysOverdue <= 90 ? '61-90' : '90+');

/** Pure dues roll-up per student from OPEN invoices (issued, balance > 0). */
export function duesSummary(invoices, today) {
  const per = new Map(); const totals = { outstandingPaise: 0, overduePaise: 0, byBucket: Object.fromEntries(AGING_BUCKETS.map((b) => [b, 0])) };
  for (const inv of invoices) {
    const bal = invoiceBalance(inv); if (inv.status !== 'issued' || bal <= 0) continue;
    const bucket = agingBucket(daysOverdue(inv, today));
    const row = per.get(String(inv.studentId)) ?? { studentId: inv.studentId, outstandingPaise: 0, overduePaise: 0, invoices: 0, oldestDueDate: inv.dueDate };
    row.outstandingPaise += bal; row.invoices += 1; if (bucket !== 'current') row.overduePaise += bal; if (inv.dueDate < row.oldestDueDate) row.oldestDueDate = inv.dueDate;
    per.set(String(inv.studentId), row);
    totals.outstandingPaise += bal; totals.byBucket[bucket] += bal; if (bucket !== 'current') totals.overduePaise += bal;
  }
  return { students: [...per.values()].sort((a, b) => b.outstandingPaise - a.outstandingPaise), totals };
}

/** Pure reconciliation of ledger-derived totals against stored counters. Returns the mismatching ids. */
export function compareCounters(ledgerNet, counters) {
  const bad = [];
  for (const [id, c] of counters) { const l = ledgerNet.get(id) ?? 0; if (l !== c) bad.push({ id, ledgerPaise: l, counterPaise: c }); }
  for (const [id, l] of ledgerNet) if (!counters.has(id) && l !== 0) bad.push({ id, ledgerPaise: l, counterPaise: 0 });
  return bad;
}
