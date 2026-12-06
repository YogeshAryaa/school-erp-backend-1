/**
 * Pure procurement rules: approval limits, amounts, goods-receipt checks and the three-way match. Integer paise and integer
 * quantities only (buy smaller units, for example grams, when a fraction is needed).
 */
export const MAX_QTY = 1_000_000;
export const MAX_MINOR = 100_000_000_000;
export const GST_RATES_BP = [0, 500, 1200, 1800, 2800]; // 0%, 5%, 12%, 18%, 28%

export const REQ_STATUSES = ['draft', 'submitted', 'returned', 'approved', 'rejected', 'ordered', 'cancelled'];
export const REQ_TRANSITIONS = { draft: ['submitted', 'cancelled'], submitted: ['approved', 'rejected', 'returned'], returned: ['submitted', 'cancelled'], approved: ['ordered', 'cancelled'], rejected: [], ordered: [], cancelled: [] };
export const REQ_EDITABLE = ['draft', 'returned'];
export const PO_STATUSES = ['draft', 'issued', 'partially_received', 'received', 'closed', 'cancelled'];
export const PO_TRANSITIONS = { draft: ['issued', 'cancelled'], issued: ['partially_received', 'received', 'cancelled'], partially_received: ['partially_received', 'received', 'closed'], received: ['closed'], closed: [], cancelled: [] };
export const INVOICE_STATUSES = ['matched', 'on_hold', 'approved', 'paid', 'rejected'];
export const INVOICE_TRANSITIONS = { matched: ['approved', 'rejected', 'on_hold'], on_hold: ['matched', 'approved', 'rejected'], approved: ['paid'], paid: [], rejected: [] };
export const can = (table, from, to) => (table[from] ?? []).includes(to);

// ------------------------------------------------------------------ approval limits
export const DEFAULT_TIERS = [{ upToMinor: 1_000_000, level: 1 }, { upToMinor: 10_000_000, level: 2 }, { upToMinor: null, level: 3 }]; // up to INR 10,000 / 1,00,000 / above
/** Tiers must rise in amount and in level, and the last one must have no upper limit so every amount has an approver level. */
export function tierProblems(tiers) {
  if (!Array.isArray(tiers) || !tiers.length || tiers.length > 3) return 'Give between one and three approval tiers';
  for (const [i, t] of tiers.entries()) {
    const last = i === tiers.length - 1;
    if (!Number.isInteger(t.level) || t.level < 1 || t.level > 3) return 'Approval levels are 1, 2 or 3';
    if (last ? t.upToMinor !== null : !Number.isInteger(t.upToMinor) || t.upToMinor <= 0) return last ? 'The last tier must have no upper limit' : 'Every tier except the last needs an upper limit in paise';
    if (i > 0 && (t.level <= tiers[i - 1].level || (!last && t.upToMinor <= tiers[i - 1].upToMinor))) return 'Tiers must rise in both amount and level';
  }
  return null;
}
export const requiredLevel = (tiers, totalMinor) => (tiers.find((t) => t.upToMinor === null || totalMinor <= t.upToMinor) ?? tiers[tiers.length - 1]).level;
/** Highest approval level a set of permission codes allows (0 = none). A level-3 approver can also approve level 1 and 2 amounts. */
export const heldLevel = (codes) => [3, 2, 1].find((n) => codes.has(`procurement.approvals.level${n}`)) ?? 0;
/** Null when the actor may decide; otherwise the reason they may not. */
export function approvalBlock({ held, required, makerId, actorId }) {
  if (String(makerId) === String(actorId)) return 'You cannot decide on a request you raised.';
  if (held < required) return `This amount needs approval level ${required}; you hold level ${held}.`;
  return null;
}

// ------------------------------------------------------------------ amounts
export const lineAmount = (quantity, unitPriceMinor) => quantity * unitPriceMinor;
export const taxOf = (amountMinor, taxBp) => Math.floor((amountMinor * taxBp + 5000) / 10000); // half-up, integer only
export function priceLines(lines) {
  const priced = lines.map((l, i) => { const amountMinor = lineAmount(l.quantity, l.unitPriceMinor); const taxMinor = taxOf(amountMinor, l.taxBp ?? 0); return { ...l, lineNo: l.lineNo ?? i + 1, taxBp: l.taxBp ?? 0, amountMinor, taxMinor, totalMinor: amountMinor + taxMinor }; });
  return { lines: priced, subtotalMinor: priced.reduce((s, l) => s + l.amountMinor, 0), taxMinor: priced.reduce((s, l) => s + l.taxMinor, 0), totalMinor: priced.reduce((s, l) => s + l.totalMinor, 0) };
}
export function requisitionTotals(items) {
  const priced = items.map((it, i) => ({ ...it, lineNo: i + 1, estimatedAmountMinor: it.quantity * it.estimatedUnitPriceMinor }));
  return { items: priced, totalMinor: priced.reduce((s, l) => s + l.estimatedAmountMinor, 0) };
}
/** A purchase order may exceed what was approved by at most the tolerance (basis points). */
export const withinApproved = (poTotalMinor, approvedMinor, toleranceBp) => poTotalMinor * 10000 <= approvedMinor * (10000 + toleranceBp);

// ------------------------------------------------------------------ goods receipt
/** poLines carry remainingQty. grnLines: { poLineNo, receivedQty, acceptedQty, rejectedQty }. Returns [{ path, message }]. */
export function grnProblems(poLines, grnLines) {
  const out = []; const seen = new Set();
  grnLines.forEach((g, i) => {
    const p = `lines.${i}`; const po = poLines.find((l) => l.lineNo === g.poLineNo);
    if (!po) return out.push({ path: `${p}.poLineNo`, message: 'This line is not on the purchase order' });
    if (seen.has(g.poLineNo)) out.push({ path: `${p}.poLineNo`, message: 'Each purchase order line can appear once per receipt' }); seen.add(g.poLineNo);
    if (![g.receivedQty, g.acceptedQty, g.rejectedQty].every(Number.isInteger) || g.receivedQty < 1 || g.acceptedQty < 0 || g.rejectedQty < 0) return out.push({ path: p, message: 'Quantities are whole numbers; received must be at least 1' });
    if (g.acceptedQty + g.rejectedQty !== g.receivedQty) out.push({ path: p, message: 'Accepted plus rejected must equal received (rejected covers damaged, short-quality and wrong items)' });
    if (g.receivedQty > po.remainingQty) out.push({ path: `${p}.receivedQty`, message: `Only ${po.remainingQty} more can be received on this line` });
    if (g.rejectedQty > 0 && !g.rejectionReason) out.push({ path: `${p}.rejectionReason`, message: 'Say why items were rejected' });
  });
  return out;
}
export const receiptQuality = (g) => (g.rejectedQty === 0 ? 'pass' : g.acceptedQty === 0 ? 'fail' : 'partial');
/** Next purchase order status from its lines after a receipt. */
export const poStatusAfterReceipt = (lines) => (lines.every((l) => l.remainingQty === 0) ? 'received' : 'partially_received');

// ------------------------------------------------------------------ three-way match: purchase order + goods received + vendor invoice
/**
 * poLines: lineNo, unitPriceMinor, taxBp, acceptedQty, billedQty (already approved on other invoices).
 * invoice: { lines: [{ poLineNo, quantity, unitPriceMinor, taxBp }], declaredTotalMinor }.
 * Returns { result: 'matched'|'mismatch', overridable, issues: [{ kind, lineNo?, message }] }.
 * Quantity problems (billing more than was received and accepted) can never be overridden; price, tax and total differences can.
 */
export function threeWayMatch(poLines, invoice, { priceToleranceBp = 0, totalToleranceMinor = 100 } = {}) {
  const issues = []; const seen = new Set();
  for (const l of invoice.lines) {
    const po = poLines.find((p) => p.lineNo === l.poLineNo);
    if (!po) { issues.push({ kind: 'unknown_line', lineNo: l.poLineNo, message: `Line ${l.poLineNo} is not on the purchase order` }); continue; }
    if (seen.has(l.poLineNo)) issues.push({ kind: 'unknown_line', lineNo: l.poLineNo, message: `Line ${l.poLineNo} appears twice` }); seen.add(l.poLineNo);
    const billable = po.acceptedQty - po.billedQty;
    if (l.quantity > billable) issues.push({ kind: 'quantity', lineNo: l.poLineNo, message: `Billed ${l.quantity} but only ${Math.max(billable, 0)} accepted and not yet billed` });
    if (l.unitPriceMinor * 10000 > po.unitPriceMinor * (10000 + priceToleranceBp)) issues.push({ kind: 'price', lineNo: l.poLineNo, message: `Unit price ${l.unitPriceMinor} is above the order price ${po.unitPriceMinor}` });
    if ((l.taxBp ?? 0) !== po.taxBp) issues.push({ kind: 'tax', lineNo: l.poLineNo, message: `Tax rate differs from the order (${l.taxBp ?? 0} vs ${po.taxBp} basis points)` });
  }
  const computed = priceLines(invoice.lines.map((l) => ({ ...l, lineNo: l.poLineNo }))).totalMinor;
  if (Math.abs(computed - invoice.declaredTotalMinor) > totalToleranceMinor) issues.push({ kind: 'total', message: `The invoice total ${invoice.declaredTotalMinor} does not match its lines (${computed})` });
  const result = issues.length ? 'mismatch' : 'matched';
  return { result, overridable: issues.length > 0 && issues.every((i) => ['price', 'tax', 'total'].includes(i.kind)), issues, computedTotalMinor: computed };
}

// ------------------------------------------------------------------ vendor data
export const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;
export const IFSC = /^[A-Z]{4}0[A-Z0-9]{6}$/;
/** Characters 3 to 12 of a GSTIN are the holder's PAN, so a mismatch means one of the two was mistyped. */
export const gstinMatchesPan = (gstin, pan) => !gstin || !pan || gstin.slice(2, 12) === pan;
export const maskAccount = (n) => (n ? `${'•'.repeat(Math.max(n.length - 4, 0))}${n.slice(-4)}` : null);

// ------------------------------------------------------------------ asset depreciation (straight line, monthly)
export function monthsBetween(from, to) {
  if (to < from) return 0;
  let m = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth());
  if (to.getUTCDate() < from.getUTCDate()) m -= 1;
  return Math.max(m, 0);
}
export function straightLine({ costMinor, salvageMinor = 0, usefulLifeMonths, purchaseDate, asOf }) {
  const depreciable = Math.max(costMinor - salvageMinor, 0); const months = Math.min(monthsBetween(purchaseDate, asOf), usefulLifeMonths);
  const accumulatedMinor = Math.floor((depreciable * months) / usefulLifeMonths);
  return { monthsElapsed: months, accumulatedMinor, bookValueMinor: costMinor - accumulatedMinor, fullyDepreciated: months >= usefulLifeMonths };
}
