import mongoose from 'mongoose';
import { AppError } from '../../shared/errors/AppError.js';
import { schoolToday } from '../../shared/utils/dates.js';
import { Student } from '../students/model.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { Payment, PaymentAllocation, Refund } from '../payments/model.js';
import { FeeInvoice } from './model.js';
import { duesSummary, compareCounters } from './rules.js';

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const range = (from, to) => ({ ...(from && { $gte: from }), ...(to && { $lte: new Date(to.getTime() + 86399999) }) });

export async function duesReport(schoolId, { academicSessionId, classId }) {
  const tz = await getSchoolTimezone(schoolId); const today = schoolToday(tz);
  const filter = { schoolId, status: 'issued', $expr: { $gt: ['$totalPaise', '$paidPaise'] }, ...(academicSessionId && { academicSessionId }) };
  if (classId) filter.studentId = { $in: await Student.distinct('_id', { schoolId, 'current.classId': classId }) };
  const invoices = await FeeInvoice.find(filter).select('studentId dueDate totalPaise paidPaise status').limit(50000).lean();
  const { students, totals } = duesSummary(invoices, today);
  const top = students.slice(0, 500);
  const names = new Map((await Student.find({ schoolId, _id: { $in: top.map((s) => s.studentId) } }).select('firstName lastName admissionNumber').lean()).map((s) => [String(s._id), s]));
  return { data: { asOf: today.toISOString().slice(0, 10), totals, studentCount: students.length, students: top.map((r) => ({ ...r, name: names.get(String(r.studentId)) ? `${names.get(String(r.studentId)).firstName} ${names.get(String(r.studentId)).lastName}` : null, admissionNumber: names.get(String(r.studentId))?.admissionNumber })) } };
}

export async function collectionsReport(schoolId, { from, to, method }) {
  if (!from || !to) throw AppError.validation([{ location: 'query', path: 'from', message: 'from and to are required' }]);
  if (to < from || (to - from) / 86400000 > 366) throw AppError.validation([{ location: 'query', path: 'to', message: 'Range must be 0-366 days' }]);
  const tz = await getSchoolTimezone(schoolId);
  const sid = oid(schoolId);
  const [paid, refunded] = await Promise.all([
    Payment.aggregate([{ $match: { schoolId: sid, status: 'captured', capturedAt: range(from, to), ...(method && { method }) } },
      { $group: { _id: { method: '$method', day: { $dateToString: { format: '%Y-%m-%d', date: '$capturedAt', timezone: tz } } }, collectedPaise: { $sum: '$amountPaise' }, count: { $sum: 1 } } }]),
    Refund.aggregate([{ $match: { schoolId: sid, status: 'processed', processedAt: range(from, to) } }, { $group: { _id: null, refundedPaise: { $sum: '$amountPaise' }, count: { $sum: 1 } } }]),
  ]);
  const byMethod = {}; const byDay = {}; let collected = 0;
  for (const r of paid) { collected += r.collectedPaise; byMethod[r._id.method] = (byMethod[r._id.method] ?? 0) + r.collectedPaise; byDay[r._id.day] = (byDay[r._id.day] ?? 0) + r.collectedPaise; }
  const refundedPaise = refunded[0]?.refundedPaise ?? 0;
  return { data: { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), collectedPaise: collected, refundedPaise, netPaise: collected - refundedPaise, byMethod, byDay: Object.fromEntries(Object.entries(byDay).sort()) } };
}

/** Compares the append-only ledger with the stored counters and lists operational exceptions. */
export async function reconciliationReport(schoolId) {
  const sid = oid(schoolId);
  const signed = { $cond: [{ $eq: ['$kind', 'reversal'] }, { $multiply: ['$amountPaise', -1] }, '$amountPaise'] };
  const [byInvoice, byPayment, invoices, payments] = await Promise.all([
    PaymentAllocation.aggregate([{ $match: { schoolId: sid } }, { $group: { _id: '$invoiceId', net: { $sum: signed } } }]),
    PaymentAllocation.aggregate([{ $match: { schoolId: sid } }, { $group: { _id: '$paymentId', net: { $sum: signed } } }]),
    FeeInvoice.find({ schoolId, paidPaise: { $gt: 0 } }).select('invoiceNumber paidPaise').lean(),
    Payment.find({ schoolId, $or: [{ allocatedPaise: { $gt: 0 } }, { status: 'captured' }, { status: { $in: ['created', 'pending', 'under_review'] } }] }).select('status allocatedPaise refundedPaise refundReservedPaise amountPaise method createdAt studentId receiptNumber').lean(),
  ]);
  const invMismatch = compareCounters(new Map(byInvoice.map((r) => [String(r._id), r.net])), new Map(invoices.map((i) => [String(i._id), i.paidPaise])));
  const payMismatch = compareCounters(new Map(byPayment.map((r) => [String(r._id), r.net])), new Map(payments.filter((p) => p.allocatedPaise > 0 || byPayment.some((b) => String(b._id) === String(p._id))).map((p) => [String(p._id), p.allocatedPaise])));
  const staleCutoff = new Date(Date.now() - 24 * 3600 * 1000);
  const stalePending = payments.filter((p) => ['created', 'pending'].includes(p.status) && p.createdAt < staleCutoff).map((p) => ({ id: p._id, createdAt: p.createdAt }));
  const underReview = payments.filter((p) => p.status === 'under_review').map((p) => ({ id: p._id }));
  const credits = payments.filter((p) => p.status === 'captured' && p.amountPaise - p.allocatedPaise - p.refundedPaise - p.refundReservedPaise > 0).map((p) => ({ id: p._id, studentId: p.studentId, unallocatedPaise: p.amountPaise - p.allocatedPaise - p.refundedPaise - p.refundReservedPaise }));
  const stuckRefunds = await Refund.find({ schoolId, $or: [{ status: 'processing', updatedAt: { $lt: staleCutoff } }, { status: 'processed', applyStatus: 'pending' }] }).select('status amountPaise').lean();
  const cap = (a) => a.slice(0, 50);
  const ok = !invMismatch.length && !payMismatch.length && !underReview.length && !stuckRefunds.length;
  return { data: { ok, invoiceCounterMismatches: cap(invMismatch), paymentCounterMismatches: cap(payMismatch), onlinePaymentsAwaitingConfirmation: cap(stalePending), paymentsUnderReview: cap(underReview), unallocatedCredits: cap(credits), stuckRefunds: cap(stuckRefunds),
    counts: { invoiceMismatches: invMismatch.length, paymentMismatches: payMismatch.length, awaiting: stalePending.length, underReview: underReview.length, credits: credits.length, stuckRefunds: stuckRefunds.length } } };
}
