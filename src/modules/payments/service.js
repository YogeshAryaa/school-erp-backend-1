import mongoose from 'mongoose';
import { AppError } from '../../shared/errors/AppError.js';
import { listScoped } from '../../shared/database/scoped.js';
import { nextSequence, pad } from '../../shared/database/counter.js';
import { withIdempotency } from '../../shared/database/idempotency.js';
import { localDateString, toUtcMidnight, schoolToday } from '../../shared/utils/dates.js';
import { recordAudit } from '../audit/service.js';
import { School } from '../schools/model.js';
import { Student } from '../students/model.js';
import { SchoolSettings } from '../schools/settings.model.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { FeeInvoice } from '../fees/model.js';
import { feeScope, canSeeStudent, getFeeStudent, scopeFilter } from '../fees/access.js';
import { invoiceBalance, validateAllocations, planRefund, refundableRemaining, paymentStatusFor } from '../fees/rules.js';
import { notifyStudentsAudience } from '../notifications/service.js';
import { Payment, PaymentAllocation, Refund } from './model.js';
import { getProvider } from './provider.js';

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const emptyPage = { page: 1, limit: 0, total: 0, totalPages: 0 };
const OFFLINE_NEEDS_REFERENCE = ['bank_transfer', 'cheque', 'upi_offline', 'card_offline'];
export const unallocated = (p) => p.amountPaise - p.allocatedPaise - p.refundedPaise - p.refundReservedPaise;
export const payView = (p) => { const o = typeof p.toObject === 'function' ? p.toObject() : p; return { ...o, displayStatus: paymentStatusFor(o), unallocatedPaise: o.status === 'captured' ? unallocated(o) : 0 }; };

// ------------------------------------------------------------------ allocation core
/**
 * Moves `amountPaise` of a captured payment onto one invoice. Both counters are updated with guarded atomic operations
 * so concurrent allocations can never exceed the payment amount or the invoice total; failures roll back what was reserved.
 */
export async function applyAllocation({ schoolId, actorId, payment, invoiceId, amountPaise }) {
  const reserved = await Payment.findOneAndUpdate({ _id: payment._id, schoolId, status: 'captured',
    $expr: { $lte: [{ $add: ['$allocatedPaise', amountPaise] }, { $subtract: ['$amountPaise', { $add: ['$refundedPaise', '$refundReservedPaise'] }] }] } }, { $inc: { allocatedPaise: amountPaise } }, { new: true });
  if (!reserved) throw AppError.conflict('The payment does not have enough unallocated balance.', 'PAYMENT_INSUFFICIENT');
  const inv = await FeeInvoice.findOneAndUpdate({ _id: invoiceId, schoolId, studentId: payment.studentId, status: 'issued', $expr: { $lte: [{ $add: ['$paidPaise', amountPaise] }, '$totalPaise'] } }, { $inc: { paidPaise: amountPaise } }, { new: true });
  if (!inv) { await Payment.updateOne({ _id: payment._id }, { $inc: { allocatedPaise: -amountPaise } }); throw AppError.conflict('The allocation exceeds the invoice balance, or the invoice is void.', 'INVOICE_BALANCE_EXCEEDED'); }
  try {
    return await PaymentAllocation.create({ schoolId, paymentId: payment._id, invoiceId, studentId: payment.studentId, amountPaise, by: actorId });
  } catch (err) {
    await FeeInvoice.updateOne({ _id: invoiceId }, { $inc: { paidPaise: -amountPaise } }); await Payment.updateOne({ _id: payment._id }, { $inc: { allocatedPaise: -amountPaise } });
    throw err;
  }
}

async function loadInvoicesFor(schoolId, studentId, ids) {
  const rows = await FeeInvoice.find({ schoolId, studentId, _id: { $in: ids } }).lean();
  return new Map(rows.map((r) => [String(r._id), r]));
}
function assertAllocationsValid(allocations, payment, invoices) {
  const problems = validateAllocations(allocations, { unallocatedPaise: unallocated(payment), invoices });
  if (problems.length) throw AppError.validation(problems.map((p) => ({ location: 'body', path: p.index >= 0 ? `allocations.${p.index}` : 'allocations', message: p.message })));
}
async function applyAll({ schoolId, actorId, payment, allocations }) {
  const done = []; const errors = [];
  for (const a of allocations) {
    try { done.push(await applyAllocation({ schoolId, actorId, payment, invoiceId: a.invoiceId, amountPaise: a.amountPaise })); }
    catch (err) { if (!err.isOperational) throw err; errors.push({ invoiceId: String(a.invoiceId), code: err.code, message: err.message }); }
  }
  return { done, errors };
}
const receiptNumber = async (schoolId, date) => `RCT-${date.getUTCFullYear()}-${pad(await nextSequence(schoolId, `receipt:${date.getUTCFullYear()}`))}`;

// ------------------------------------------------------------------ manual (offline) payments
export async function recordManualPayment(schoolId, grants, actorId, body, key, ctx) {
  const student = await getFeeStudent(schoolId, grants, body.studentId);
  const tz = await getSchoolTimezone(schoolId); const today = localDateString(new Date(), tz);
  const received = body.receivedOn ?? toUtcMidnight(today);
  if (received.toISOString().slice(0, 10) > today) throw AppError.validation([{ location: 'body', path: 'receivedOn', message: 'Cannot be in the future' }]);
  if (OFFLINE_NEEDS_REFERENCE.includes(body.method) && !body.reference) throw AppError.validation([{ location: 'body', path: 'reference', message: `A reference (cheque/UTR/transaction number) is required for ${body.method}` }]);
  const allocations = body.allocations ?? [];
  const sum = allocations.reduce((a, x) => a + x.amountPaise, 0);
  if (sum > body.amountPaise) throw AppError.validation([{ location: 'body', path: 'allocations', message: 'Allocations exceed the payment amount' }]);

  const { replayed, response } = await withIdempotency({ schoolId, scope: 'payments.manual', key, payload: { ...body, studentId: String(body.studentId) } }, async () => {
    // Everything that depends on the CURRENT state of the books runs inside the idempotent step: a retry of a request that already succeeded must replay
    // its stored answer, not be re-checked against balances that its own first run already changed. A same-reference payment is reported as a duplicate first.
    if (body.reference && await Payment.exists({ schoolId, method: body.method, reference: body.reference, status: 'captured' })) throw AppError.conflict('A payment with the same method and reference has already been recorded.', 'DUPLICATE_TRANSACTION');
    if (allocations.length) assertAllocationsValid(allocations, { amountPaise: body.amountPaise, allocatedPaise: 0, refundedPaise: 0, refundReservedPaise: 0 }, await loadInvoicesFor(schoolId, student._id, allocations.map((a) => a.invoiceId)));
    let payment;
    try {
      payment = await Payment.create({ schoolId, studentId: student._id, method: body.method, amountPaise: body.amountPaise, status: 'captured', reference: body.reference, receivedOn: received, note: body.note,
        capturedAt: new Date(), receiptNumber: await receiptNumber(schoolId, received), history: [{ status: 'captured', at: new Date(), note: 'recorded manually' }], recordedBy: actorId });
    } catch (err) { if (err.code === 11000) throw AppError.conflict('A payment with the same method and reference has already been recorded.', 'DUPLICATE_TRANSACTION'); throw err; }
    const { done, errors } = await applyAll({ schoolId, actorId, payment, allocations });
    await recordAudit(ctx, { schoolId, actorId, action: 'payments.record_manual', resourceType: 'payment', resourceId: payment._id, changes: { amountPaise: payment.amountPaise, method: payment.method, allocations: done.length, allocationErrors: errors.length } });
    await notifyStudentsAudience({ schoolId, studentIds: [student._id], templateKey: 'payment_received', dedupeKey: `payment:${payment._id}`, data: { paymentId: String(payment._id) }, students: false });
    const fresh = await Payment.findById(payment._id).lean();
    return JSON.parse(JSON.stringify({ payment: payView(fresh), allocations: done.map((d) => d.toObject()), allocationErrors: errors }));
  });
  return { data: response, meta: replayed ? { idempotentReplay: true } : {} };
}

export async function allocatePayment(schoolId, grants, actorId, id, { allocations }, ctx) {
  const payment = await Payment.findOne({ _id: id, schoolId });
  const scope = await feeScope(schoolId, grants);
  if (!payment || !canSeeStudent(scope, payment.studentId)) throw AppError.notFound('Payment not found.');
  if (payment.status !== 'captured') throw AppError.conflict('Only captured payments can be allocated.', 'PAYMENT_NOT_CAPTURED');
  assertAllocationsValid(allocations, payment, await loadInvoicesFor(schoolId, payment.studentId, allocations.map((a) => a.invoiceId)));
  const { done, errors } = await applyAll({ schoolId, actorId, payment, allocations });
  if (!done.length && errors.length) throw AppError.conflict(errors[0].message, errors[0].code);
  await recordAudit(ctx, { schoolId, actorId, action: 'payments.allocate', resourceType: 'payment', resourceId: id, changes: { allocations: done.length, errors: errors.length } });
  return { data: { allocations: done.map((d) => d.toObject()), allocationErrors: errors, payment: payView(await Payment.findById(id).lean()) } };
}

// ------------------------------------------------------------------ online checkout
/**
 * Creates a provider order for the selected invoices. Amounts are computed here from the invoice balances; nothing the
 * client says about paying or about prices is trusted. The payment only becomes 'captured' from a verified provider webhook.
 */
export async function createCheckout(schoolId, grants, actorId, body, key, ctx) {
  const student = await getFeeStudent(schoolId, grants, body.studentId);
  const invoices = await loadInvoicesFor(schoolId, student._id, body.items.map((i) => i.invoiceId));
  const intended = body.items.map((it, i) => {
    const inv = invoices.get(String(it.invoiceId));
    if (!inv || inv.status !== 'issued') throw AppError.validation([{ location: 'body', path: `items.${i}.invoiceId`, message: 'Invoice not found for this student, or not payable' }]);
    const bal = invoiceBalance(inv);
    if (bal <= 0) throw AppError.validation([{ location: 'body', path: `items.${i}.invoiceId`, message: 'Invoice is already paid' }]);
    const amt = it.amountPaise ?? bal;
    if (amt > bal) throw AppError.validation([{ location: 'body', path: `items.${i}.amountPaise`, message: 'Amount exceeds the invoice balance' }]);
    return { invoiceId: inv._id, amountPaise: amt };
  });
  if (new Set(intended.map((i) => String(i.invoiceId))).size !== intended.length) throw AppError.validation([{ location: 'body', path: 'items', message: 'Duplicate invoice' }]);
  const total = intended.reduce((a, i) => a + i.amountPaise, 0);
  const provider = getProvider();
  const { replayed, response } = await withIdempotency({ schoolId, scope: 'payments.checkout', key, payload: { studentId: String(student._id), items: body.items } }, async () => {
    const payment = await Payment.create({ schoolId, studentId: student._id, method: 'online', provider: provider.name, amountPaise: total, intendedAllocations: intended, recordedBy: actorId, history: [{ status: 'created', at: new Date() }] });
    try {
      const order = await provider.createOrder({ amountPaise: total, currency: 'INR', receipt: String(payment._id), notes: { paymentId: String(payment._id) } });
      await Payment.updateOne({ _id: payment._id }, { $set: { providerOrderId: order.orderId, status: 'pending' }, $push: { history: { status: 'pending', at: new Date(), note: 'order created' } } });
      await recordAudit(ctx, { schoolId, actorId, action: 'payments.checkout', resourceType: 'payment', resourceId: payment._id, changes: { amountPaise: total, invoices: intended.length } });
      return { paymentId: String(payment._id), orderId: order.orderId, keyId: order.keyId, amountPaise: total, currency: 'INR' };
    } catch (err) {
      await Payment.updateOne({ _id: payment._id, status: 'created' }, { $set: { status: 'failed' }, $push: { history: { status: 'failed', at: new Date(), note: 'provider order creation failed' } } });
      throw err;
    }
  });
  return { data: response, meta: replayed ? { idempotentReplay: true } : {} };
}

// ------------------------------------------------------------------ reads
export async function listPayments(schoolId, grants, query) {
  const scope = await feeScope(schoolId, grants);
  if (scope.mode === 'none') return { data: { payments: [] }, meta: emptyPage };
  const extra = { ...scopeFilter(scope) };
  if (query.from || query.to) extra.createdAt = { ...(query.from && { $gte: query.from }), ...(query.to && { $lte: query.to }) };
  const { items, meta } = await listScoped(Payment, schoolId, query, { filterFields: ['studentId', 'status', 'method'], sortFields: ['createdAt', 'amountPaise'], defaultSort: '-createdAt', extra, select: '-history -intendedAllocations' });
  return { data: { payments: items.map(payView) }, meta };
}
async function loadVisible(schoolId, grants, id) {
  const p = await Payment.findOne({ _id: id, schoolId });
  const scope = await feeScope(schoolId, grants);
  if (!p || !canSeeStudent(scope, p.studentId)) throw AppError.notFound('Payment not found.');
  return p;
}
export async function getPayment(schoolId, grants, id) {
  const p = await loadVisible(schoolId, grants, id);
  const [allocations, refunds] = await Promise.all([PaymentAllocation.find({ schoolId, paymentId: p._id }).sort({ createdAt: 1 }).lean(), Refund.find({ schoolId, paymentId: p._id }).sort({ createdAt: -1 }).lean()]);
  return { data: { payment: payView(p), allocations, refunds } };
}
export async function receipt(schoolId, grants, id) {
  const p = await loadVisible(schoolId, grants, id);
  if (p.status !== 'captured') throw AppError.conflict('A receipt exists only for captured payments.', 'PAYMENT_NOT_CAPTURED');
  const [school, student, allocs] = await Promise.all([School.findById(schoolId).select('name address contact').lean(), Student.findOne({ _id: p.studentId, schoolId }).select('firstName lastName admissionNumber').lean(), PaymentAllocation.find({ schoolId, paymentId: p._id }).lean()]);
  const invoices = await FeeInvoice.find({ schoolId, _id: { $in: allocs.map((a) => a.invoiceId) } }).select('invoiceNumber label').lean();
  const num = new Map(invoices.map((i) => [String(i._id), i]));
  const net = new Map();
  for (const a of allocs) net.set(String(a.invoiceId), (net.get(String(a.invoiceId)) ?? 0) + (a.kind === 'reversal' ? -a.amountPaise : a.amountPaise));
  return { data: { receipt: { receiptNumber: p.receiptNumber, school, student: student && { name: `${student.firstName} ${student.lastName}`, admissionNumber: student.admissionNumber }, method: p.method, reference: p.reference ?? null,
    amountPaise: p.amountPaise, currency: p.currency, receivedOn: p.receivedOn ?? p.capturedAt, allocations: [...net].filter(([, v]) => v > 0).map(([invoiceId, amountPaise]) => ({ invoiceNumber: num.get(invoiceId)?.invoiceNumber, label: num.get(invoiceId)?.label, amountPaise })),
    unallocatedPaise: unallocated(p), refundedPaise: p.refundedPaise } } };
}

// ------------------------------------------------------------------ refunds
export async function requestRefund(schoolId, grants, actorId, id, { amountPaise, reason }, ctx) {
  const p = await loadVisible(schoolId, grants, id);
  if (p.status !== 'captured') throw AppError.conflict('Only captured payments can be refunded.', 'PAYMENT_NOT_CAPTURED');
  // Reserve first (atomic): concurrent requests can never reserve more than the refundable amount.
  const reserved = await Payment.findOneAndUpdate({ _id: id, schoolId, status: 'captured', $expr: { $gte: [{ $subtract: ['$amountPaise', { $add: ['$refundedPaise', '$refundReservedPaise'] }] }, amountPaise] } }, { $inc: { refundReservedPaise: amountPaise } }, { new: true });
  if (!reserved) throw AppError.conflict('The refund exceeds the refundable amount of this payment.', 'REFUND_EXCEEDS_PAYMENT');
  const settings = await SchoolSettings.findOne({ schoolId }).lean();
  const needsApproval = settings?.approvals?.refund?.required ?? true;
  let refund;
  try { refund = await Refund.create({ schoolId, paymentId: p._id, studentId: p.studentId, amountPaise, reason, requestedBy: actorId, status: needsApproval ? 'requested' : 'approved', ...(needsApproval ? {} : { approvedAt: new Date(), decisionNote: 'approval not required by school policy' }) }); }
  catch (err) { await Payment.updateOne({ _id: id }, { $inc: { refundReservedPaise: -amountPaise } }); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'refunds.request', resourceType: 'refund', resourceId: refund._id, reason, changes: { paymentId: String(p._id), amountPaise, needsApproval } });
  return { data: { refund: refund.toObject() } };
}

export async function listRefunds(schoolId, grants, query) {
  const scope = await feeScope(schoolId, grants);
  if (scope.mode !== 'all') return { data: { refunds: [] }, meta: emptyPage };
  const { items, meta } = await listScoped(Refund, schoolId, query, { filterFields: ['status', 'paymentId', 'studentId'], sortFields: ['createdAt', 'amountPaise'], defaultSort: '-createdAt' });
  return { data: { refunds: items }, meta };
}

const releaseReservation = (refund) => Payment.updateOne({ _id: refund.paymentId }, { $inc: { refundReservedPaise: -refund.amountPaise } });

export async function decideRefund(schoolId, actorId, id, decision, note, ctx) {
  const refund = await Refund.findOne({ _id: id, schoolId });
  if (!refund) throw AppError.notFound('Refund request not found.');
  const settings = await SchoolSettings.findOne({ schoolId }).lean();
  if ((settings?.approvals?.refund?.required ?? true) && String(refund.requestedBy) === String(actorId)) throw AppError.forbidden('A refund must be decided by someone other than the requester.', 'SEPARATION_OF_DUTIES');
  const to = decision === 'approve' ? 'approved' : 'rejected';
  const updated = await Refund.findOneAndUpdate({ _id: id, schoolId, status: 'requested' }, { $set: { status: to, approvedBy: actorId, approvedAt: new Date(), decisionNote: note } }, { new: true });
  if (!updated) throw AppError.conflict('Only requested refunds can be approved or rejected.', 'INVALID_STATE_TRANSITION');
  if (to === 'rejected') await releaseReservation(updated);
  await recordAudit(ctx, { schoolId, actorId, action: `refunds.${decision}`, resourceType: 'refund', resourceId: id, reason: note });
  return { data: { refund: updated.toObject() } };
}

/** Net (allocated - reversed) per allocation row of a payment, newest first. */
async function netAllocationRows(schoolId, paymentId) {
  const rows = await PaymentAllocation.find({ schoolId, paymentId }).lean();
  const reversed = new Map();
  for (const r of rows.filter((x) => x.kind === 'reversal')) reversed.set(String(r.reversesAllocationId), (reversed.get(String(r.reversesAllocationId)) ?? 0) + r.amountPaise);
  return rows.filter((x) => x.kind === 'allocation').map((a) => ({ ...a, netPaise: a.amountPaise - (reversed.get(String(a._id)) ?? 0) })).filter((a) => a.netPaise > 0);
}

/**
 * Applies a processed refund exactly once and is safe to re-run after a crash:
 *  - reversal rows are unique per (refund, allocation), so a repeated run never reverses twice;
 *  - invoice/payment counters move only when a reversal row was actually inserted;
 *  - only the amount not yet reversed by an earlier run is planned.
 * The unallocated part is taken first, then allocations are reversed newest-first (see planRefund).
 */
export async function finalizeRefund(schoolId, refundId, { providerRefundId } = {}) {
  const claimed = await Refund.findOneAndUpdate({ _id: refundId, schoolId, status: 'processing' }, { $set: { status: 'processed', processedAt: new Date(), ...(providerRefundId && { providerRefundId }) } }, { new: true });
  const refund = claimed ?? await Refund.findOne({ _id: refundId, schoolId, status: 'processed', applyStatus: 'pending' });
  if (!refund) return null; // already fully applied, or not finalisable
  const payment = await Payment.findOne({ _id: refund.paymentId, schoolId }).lean();
  const priorReversals = await PaymentAllocation.find({ schoolId, refundId: refund._id, kind: 'reversal' }).lean();
  const alreadyReversed = priorReversals.reduce((a, r) => a + r.amountPaise, 0);
  const otherReservations = payment.refundReservedPaise - refund.amountPaise;
  const unallocatedForThisRefund = Math.max(0, payment.amountPaise - payment.allocatedPaise - payment.refundedPaise - otherReservations - alreadyReversed);
  const rows = await netAllocationRows(schoolId, payment._id);
  const plan = planRefund({ amountPaise: refund.amountPaise - alreadyReversed, unallocatedPaise: unallocatedForThisRefund, allocations: rows });
  const invoiceOf = new Map(rows.map((r) => [String(r._id), r.invoiceId]));
  for (const rev of plan.reversals) {
    try {
      await PaymentAllocation.create({ schoolId, paymentId: payment._id, invoiceId: invoiceOf.get(String(rev.allocationId)), studentId: payment.studentId, kind: 'reversal', amountPaise: rev.amountPaise, reversesAllocationId: rev.allocationId, refundId: refund._id });
    } catch (err) { if (err.code === 11000) continue; throw err; } // already reversed by an earlier run
    await FeeInvoice.updateOne({ _id: invoiceOf.get(String(rev.allocationId)), schoolId }, { $inc: { paidPaise: -rev.amountPaise } });
    await Payment.updateOne({ _id: payment._id }, { $inc: { allocatedPaise: -rev.amountPaise } });
  }
  const finished = await Payment.findOneAndUpdate({ _id: payment._id, schoolId, $expr: { $lte: [{ $add: ['$allocatedPaise', '$refundedPaise', refund.amountPaise] }, '$amountPaise'] } },
    { $inc: { refundedPaise: refund.amountPaise, refundReservedPaise: -refund.amountPaise } }, { new: true });
  if (!finished) { await Refund.updateOne({ _id: refund._id }, { $set: { status: 'failed', failureReason: 'Payment counters were inconsistent at finalisation; needs manual review' } }); return null; }
  await Refund.updateOne({ _id: refund._id }, { $set: { applyStatus: 'applied' } });
  return refund;
}

export async function processRefund(schoolId, actorId, id, { reference }, key, ctx) {
  const refund = await Refund.findOne({ _id: id, schoolId });
  if (!refund) throw AppError.notFound('Refund request not found.');
  const payment = await Payment.findOne({ _id: refund.paymentId, schoolId }).lean();
  if (payment.method !== 'online' && !reference) throw AppError.validation([{ location: 'body', path: 'reference', message: 'Enter the payout reference (cheque / UTR / voucher) for an offline refund' }]);
  const { replayed, response } = await withIdempotency({ schoolId, scope: 'refunds.process', key, payload: { id: String(id), reference } }, async () => {
    const claimed = await Refund.findOneAndUpdate({ _id: id, schoolId, status: 'approved' }, { $set: { status: 'processing', processedBy: actorId, reference } }, { new: true });
    if (!claimed) throw AppError.conflict('Only approved refunds can be processed.', 'INVALID_STATE_TRANSITION');
    let providerRefundId; let immediate = payment.method !== 'online';
    if (payment.method === 'online') {
      try {
        const r = await getProvider().refund({ providerPaymentId: payment.providerPaymentId, amountPaise: claimed.amountPaise, receipt: String(claimed._id) });
        providerRefundId = r.refundId; immediate = r.status === 'processed';
        await Refund.updateOne({ _id: id }, { $set: { providerRefundId } });
      } catch (err) {
        await Refund.updateOne({ _id: id, status: 'processing' }, { $set: { status: 'failed', failureReason: String(err.message).slice(0, 200) } });
        await releaseReservation(claimed);
        await recordAudit(ctx, { schoolId, actorId, action: 'refunds.process', resourceType: 'refund', resourceId: id, result: 'failure', reason: err.message });
        throw err;
      }
    }
    if (immediate) await finalizeRefund(schoolId, id, { providerRefundId });
    await recordAudit(ctx, { schoolId, actorId, action: 'refunds.process', resourceType: 'refund', resourceId: id, changes: { amountPaise: claimed.amountPaise, immediate } });
    return JSON.parse(JSON.stringify({ refund: (await Refund.findById(id).lean()), awaitingProviderConfirmation: !immediate }));
  });
  return { data: response, meta: replayed ? { idempotentReplay: true } : {} };
}
export { schoolToday };
