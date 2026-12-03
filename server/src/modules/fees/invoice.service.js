import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped } from '../../shared/database/scoped.js';
import { nextSequence, pad } from '../../shared/database/counter.js';
import { schoolToday, addDays } from '../../shared/utils/dates.js';
import { recordAudit } from '../audit/service.js';
import { Student } from '../students/model.js';
import { SchoolSettings } from '../schools/settings.model.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { PaymentAllocation } from '../payments/model.js';
import { notifyStudentsAudience } from '../notifications/service.js';
import { FeeStructure, FeeAssignment, FeeConcession, FeeInvoice, InvoiceAdjustment } from './model.js';
import { computeInvoiceAmounts, invoiceBalance, invoiceState } from './rules.js';
import { feeScope, canSeeStudent, scopeFilter } from './access.js';

const emptyPage = { page: 1, limit: 0, total: 0, totalPages: 0 };
export const view = (inv, today) => { const o = typeof inv.toObject === 'function' ? inv.toObject() : inv; return { ...o, balancePaise: invoiceBalance(o), state: invoiceState(o, today) }; };

/** Mongo expressions for the derived invoice states. */
function stateFilter(state, today) {
  const open = { status: 'issued', $expr: { $gt: ['$totalPaise', '$paidPaise'] } };
  switch (state) {
    case 'void': return { status: 'void' };
    case 'paid': return { status: 'issued', $expr: { $lte: ['$totalPaise', '$paidPaise'] } };
    case 'overdue': return { ...open, dueDate: { $lt: today } };
    case 'partially_paid': return { ...open, dueDate: { $gte: today }, paidPaise: { $gt: 0 } };
    default: return { ...open, dueDate: { $gte: today }, paidPaise: 0 };
  }
}

export async function listInvoices(schoolId, grants, query) {
  const scope = await feeScope(schoolId, grants);
  if (scope.mode === 'none') return { data: { invoices: [] }, meta: emptyPage };
  const tz = await getSchoolTimezone(schoolId); const today = schoolToday(tz);
  const extra = { ...scopeFilter(scope) };
  if (query.state) Object.assign(extra, stateFilter(query.state, today));
  if (query.dueBefore || query.dueAfter) extra.dueDate = { ...extra.dueDate, ...(query.dueBefore && { $lt: query.dueBefore }), ...(query.dueAfter && { $gt: query.dueAfter }) };
  const { items, meta } = await listScoped(FeeInvoice, schoolId, query, { filterFields: ['studentId', 'academicSessionId', 'feeStructureId'], sortFields: ['dueDate', 'invoiceNumber', 'createdAt'], defaultSort: '-dueDate', extra });
  return { data: { invoices: items.map((i) => view(i, today)) }, meta };
}

async function netAllocations(schoolId, invoiceId) {
  const rows = await PaymentAllocation.find({ schoolId, invoiceId }).sort({ createdAt: 1 }).lean();
  return rows;
}

export async function getInvoice(schoolId, grants, id) {
  const inv = await FeeInvoice.findOne({ _id: id, schoolId });
  const scope = await feeScope(schoolId, grants);
  if (!inv || !canSeeStudent(scope, inv.studentId)) throw AppError.notFound('Invoice not found.');
  const tz = await getSchoolTimezone(schoolId);
  const [ledger, adjustments] = await Promise.all([netAllocations(schoolId, inv._id), InvoiceAdjustment.find({ schoolId, invoiceId: inv._id }).sort({ createdAt: -1 }).lean()]);
  return { data: { invoice: view(inv, schoolToday(tz)), allocations: ledger, adjustments } };
}

/**
 * Generates one installment's invoices for every actively-assigned, active student. Idempotent: the unique key
 * (student, structure, installment) means a rerun or concurrent run creates nothing twice. Concessions already
 * approved are applied; later approvals do not alter issued invoices (use an adjustment).
 */
export async function generateInvoices(schoolId, actorId, { feeStructureId, installmentIndex, issueDate }, ctx) {
  const structure = await FeeStructure.findOne({ _id: feeStructureId, schoolId, status: 'active' }).lean();
  if (!structure) throw AppError.validation([{ location: 'body', path: 'feeStructureId', message: 'Fee structure not found or not active' }]);
  const inst = structure.installments[installmentIndex];
  if (!inst) throw AppError.validation([{ location: 'body', path: 'installmentIndex', message: 'No such installment' }]);
  const tz = await getSchoolTimezone(schoolId);
  const issued = issueDate ?? schoolToday(tz);
  const assignments = await FeeAssignment.find({ schoolId, feeStructureId, status: 'active' }).select('studentId').lean();
  const active = new Set((await Student.find({ schoolId, _id: { $in: assignments.map((a) => a.studentId) }, status: 'active' }).select('_id').lean()).map((s) => String(s._id)));
  const concessions = await FeeConcession.find({ schoolId, academicSessionId: structure.academicSessionId, status: 'approved' }).lean();
  const byStudent = new Map();
  for (const c of concessions) byStudent.set(String(c.studentId), [...(byStudent.get(String(c.studentId)) ?? []), c]);
  const bps = structure.installments.map((i) => i.percentBp);
  const year = issued.getUTCFullYear();
  let created = 0; let skipped = 0; const newlyBilled = [];
  for (const a of assignments) {
    if (!active.has(String(a.studentId))) { skipped += 1; continue; }
    if (await FeeInvoice.exists({ schoolId, studentId: a.studentId, feeStructureId, installmentIndex })) { skipped += 1; continue; }
    const amounts = computeInvoiceAmounts({ items: structure.items, bps, index: installmentIndex, concessions: byStudent.get(String(a.studentId)) ?? [] });
    if (amounts.totalPaise <= 0) { skipped += 1; continue; }
    try {
      await FeeInvoice.create({ schoolId, invoiceNumber: `INV-${year}-${pad(await nextSequence(schoolId, `invoice:${year}`))}`, studentId: a.studentId, academicSessionId: structure.academicSessionId, feeStructureId, installmentIndex, label: inst.label,
        issueDate: issued, dueDate: inst.dueDate, lines: amounts.lines, concessionLines: amounts.concessionLines, subtotalPaise: amounts.subtotalPaise, concessionPaise: amounts.concessionPaise, totalPaise: amounts.totalPaise, createdBy: actorId });
      created += 1; newlyBilled.push(a.studentId);
    } catch (err) { if (err.code === 11000) skipped += 1; else throw err; }
  }
  await recordAudit(ctx, { schoolId, actorId, action: 'fee_invoices.generate', resourceType: 'fee_structure', resourceId: feeStructureId, changes: { installmentIndex, created, skipped } });
  if (newlyBilled.length) await notifyStudentsAudience({ schoolId, studentIds: newlyBilled, templateKey: 'fee_invoice_issued', dedupeKey: `invoices:${feeStructureId}:${installmentIndex}`, data: { feeStructureId: String(feeStructureId) }, students: false }); // guardians only; best effort
  return { data: { created, skipped } };
}

/** Void is only possible while nothing has been paid; otherwise refund/reverse first. Invoices are never deleted. */
export async function voidInvoice(schoolId, actorId, id, { reason }, ctx) {
  const inv = await getOr404(FeeInvoice, schoolId, id, 'Invoice');
  const v = await FeeInvoice.findOneAndUpdate({ _id: id, schoolId, status: 'issued', paidPaise: 0 }, { $set: { status: 'void', voidedAt: new Date(), voidedBy: actorId, voidReason: reason } }, { new: true });
  if (!v) throw inv.status === 'void' ? AppError.conflict('Invoice is already void.', 'INVALID_STATE_TRANSITION') : AppError.conflict('Payments exist against this invoice. Reverse them through a refund first.', 'HAS_PAYMENTS');
  await recordAudit(ctx, { schoolId, actorId, action: 'fee_invoices.void', resourceType: 'fee_invoice', resourceId: id, reason });
  return { data: { invoice: view(v, new Date()) } };
}

/** Signed correction with reason. The guard stops an adjustment from pushing the total below what has already been paid. */
export async function adjustInvoice(schoolId, actorId, id, { amountPaise, reason }, ctx) {
  await getOr404(FeeInvoice, schoolId, id, 'Invoice');
  const inv = await FeeInvoice.findOneAndUpdate({ _id: id, schoolId, status: 'issued', $expr: { $gte: [{ $add: ['$totalPaise', amountPaise] }, '$paidPaise'] } }, { $inc: { adjustmentPaise: amountPaise, totalPaise: amountPaise } }, { new: true });
  if (!inv) throw AppError.conflict('The adjustment would make the total less than the amount already paid, or the invoice is void.', 'ADJUSTMENT_REJECTED');
  await InvoiceAdjustment.create({ schoolId, invoiceId: id, amountPaise, reason, by: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'fee_invoices.adjust', resourceType: 'fee_invoice', resourceId: id, reason, changes: { amountPaise } });
  return { data: { invoice: view(inv, new Date()) } };
}

/** Once per invoice, after due date + grace, only when unpaid. Safe to run repeatedly (atomic on lateFeeAppliedAt). */
export async function applyLateFees(schoolId, actorId, ctx) {
  const settings = await SchoolSettings.findOne({ schoolId }).lean();
  const policy = settings?.fees?.lateFee;
  if (!policy?.enabled || !policy.flatPaise) return { data: { applied: 0, enabled: false } };
  const tz = await getSchoolTimezone(schoolId); const cutoff = addDays(schoolToday(tz), -(policy.graceDays ?? 0));
  const due = await FeeInvoice.find({ schoolId, status: 'issued', lateFeeAppliedAt: { $exists: false }, dueDate: { $lt: cutoff }, $expr: { $gt: ['$totalPaise', '$paidPaise'] } }).select('_id').limit(1000).lean();
  let applied = 0;
  for (const d of due) {
    const r = await FeeInvoice.updateOne({ _id: d._id, schoolId, status: 'issued', lateFeeAppliedAt: { $exists: false }, $expr: { $gt: ['$totalPaise', '$paidPaise'] } }, { $inc: { lateFeePaise: policy.flatPaise, totalPaise: policy.flatPaise }, $set: { lateFeeAppliedAt: new Date() } });
    applied += r.modifiedCount;
  }
  await recordAudit(ctx, { schoolId, actorId, action: 'fee_invoices.apply_late_fees', resourceType: 'fee_invoice', changes: { applied } });
  return { data: { applied, enabled: true } };
}
