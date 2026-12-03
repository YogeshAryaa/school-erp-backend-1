import { AppError } from '../../shared/errors/AppError.js';
import { logger } from '../../config/logger.js';
import { nextSequence, pad } from '../../shared/database/counter.js';
import { recordAudit } from '../audit/service.js';
import { Payment, Refund, WebhookEvent } from './model.js';
import { getProvider } from './provider.js';
import { applyAllocation, finalizeRefund } from './service.js';
import { notifyStudentsAudience } from '../notifications/service.js';

const hist = (status, note) => ({ status, at: new Date(), note });

async function onCaptured(ev, ctx) {
  const payment = await Payment.findOne({ provider: getProvider().name, providerOrderId: ev.orderId }).lean();
  if (!payment) { logger.warn({ orderId: ev.orderId }, 'webhook for unknown order'); return { ignored: 'unknown_order' }; }
  const schoolId = payment.schoolId;
  // The amount and currency must match what WE created the order for; a mismatch is parked for human review, never captured.
  if (ev.amountPaise !== payment.amountPaise || ev.currency !== payment.currency) {
    await Payment.updateOne({ _id: payment._id, status: { $in: ['created', 'pending'] } }, { $set: { status: 'under_review' }, $push: { history: hist('under_review', 'provider amount/currency mismatch') } });
    await recordAudit(ctx, { schoolId, action: 'payments.webhook_mismatch', resourceType: 'payment', resourceId: payment._id, result: 'denied', changes: { expected: payment.amountPaise, received: ev.amountPaise } });
    return { ignored: 'amount_mismatch' };
  }
  const year = new Date().getUTCFullYear();
  let captured;
  try {
    captured = await Payment.findOneAndUpdate({ _id: payment._id, status: { $in: ['created', 'pending'] } },
      { $set: { status: 'captured', providerPaymentId: ev.providerPaymentId, capturedAt: new Date(), receivedOn: new Date(), receiptNumber: `RCT-${year}-${pad(await nextSequence(schoolId, `receipt:${year}`))}` }, $push: { history: hist('captured', 'verified provider webhook') } }, { new: true });
  } catch (err) {
    if (err.code !== 11000) throw err;
    await Payment.updateOne({ _id: payment._id, status: { $in: ['created', 'pending'] } }, { $set: { status: 'under_review' }, $push: { history: hist('under_review', 'duplicate provider transaction id') } });
    await recordAudit(ctx, { schoolId, action: 'payments.duplicate_transaction', resourceType: 'payment', resourceId: payment._id, result: 'denied' });
    return { ignored: 'duplicate_transaction' };
  }
  if (!captured) return { ignored: 'already_processed' }; // a second delivery with a different event id lands here: no double capture
  const errors = [];
  for (const a of payment.intendedAllocations) {
    try { await applyAllocation({ schoolId, actorId: null, payment: captured, invoiceId: a.invoiceId, amountPaise: a.amountPaise }); }
    catch (err) { if (!err.isOperational) throw err; errors.push({ invoiceId: String(a.invoiceId), code: err.code }); }
  }
  if (errors.length) await Payment.updateOne({ _id: payment._id }, { $push: { history: hist('captured', `${errors.length} allocation(s) could not be applied; funds kept as unallocated credit`) } });
  await recordAudit(ctx, { schoolId, action: 'payments.captured', resourceType: 'payment', resourceId: payment._id, changes: { amountPaise: payment.amountPaise, allocationFailures: errors.length } });
  await notifyStudentsAudience({ schoolId, studentIds: [payment.studentId], templateKey: 'payment_received', dedupeKey: `payment:${payment._id}`, data: { paymentId: String(payment._id) }, students: false });
  return { captured: true, allocationFailures: errors.length };
}

async function onFailed(ev, ctx) {
  const r = await Payment.findOneAndUpdate({ provider: getProvider().name, providerOrderId: ev.orderId, status: { $in: ['created', 'pending'] } }, { $set: { status: 'failed' }, $push: { history: hist('failed', 'provider reported failure') } }, { new: true });
  if (!r) return { ignored: 'not_pending' }; // a captured payment can never be turned into a failure by a late event
  await recordAudit(ctx, { schoolId: r.schoolId, action: 'payments.failed', resourceType: 'payment', resourceId: r._id, result: 'failure' });
  return { failed: true };
}

async function onRefundProcessed(ev, ctx) {
  const refund = await Refund.findOne({ providerRefundId: ev.refundId }).lean();
  if (!refund) return { ignored: 'unknown_refund' };
  const done = await finalizeRefund(refund.schoolId, refund._id, { providerRefundId: ev.refundId });
  if (done) await recordAudit(ctx, { schoolId: refund.schoolId, action: 'refunds.provider_confirmed', resourceType: 'refund', resourceId: refund._id });
  return { refundFinalized: Boolean(done) };
}

/** Verifies the signature over the RAW body, de-duplicates by event id, then processes. Duplicates and replays are harmless. */
export async function handleWebhook(providerName, rawBody, headers, ctx) {
  const provider = getProvider();
  if (providerName !== provider.name) throw AppError.notFound('Unknown payment provider.');
  const v = provider.verifyWebhook(rawBody, headers);
  if (!v.valid) throw AppError.unauthorized('Invalid webhook signature.', 'INVALID_SIGNATURE');
  if (!v.event) return { received: true, ignored: 'unsupported_event' };
  try { await WebhookEvent.create({ provider: providerName, eventId: v.eventId, type: v.event.type }); }
  catch (err) { if (err.code === 11000) return { received: true, duplicate: true }; throw err; }
  try {
    const handlers = { 'payment.captured': onCaptured, 'payment.failed': onFailed, 'refund.processed': onRefundProcessed };
    return { received: true, ...(await handlers[v.event.type](v.event, ctx)) };
  } catch (err) {
    await WebhookEvent.deleteOne({ provider: providerName, eventId: v.eventId }); // let the provider's retry reprocess
    throw err;
  }
}
