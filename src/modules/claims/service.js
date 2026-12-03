import { AppError } from '../../shared/errors/AppError.js';
import { listScoped } from '../../shared/database/scoped.js';
import { nextSequence, pad } from '../../shared/database/counter.js';
import { localDateString, toUtcMidnight, addDays } from '../../shared/utils/dates.js';
import { recordAudit } from '../audit/service.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { storeDocument } from '../documents/service.js';
import { assertStaffVisible, requireOwnStaff, visibleStaffIds } from '../hr/access.js';
import { Reimbursement, Expense } from './model.js';

const CLAIM_TRANSITIONS = { submitted: ['approved', 'rejected', 'cancelled'], approved: ['paid', 'cancelled'], rejected: [], paid: [], cancelled: [] };
const emptyPage = { page: 1, limit: 0, total: 0, totalPages: 0 };
const MAX_AGE_DAYS = 180;
async function checkDate(schoolId, d) {
  const today = toUtcMidnight(localDateString(new Date(), await getSchoolTimezone(schoolId)));
  if (d > today) throw AppError.validation([{ location: 'body', path: 'expenseDate', message: 'The expense date cannot be in the future' }]);
  if (d < addDays(today, -MAX_AGE_DAYS)) throw AppError.validation([{ location: 'body', path: 'expenseDate', message: `Claims older than ${MAX_AGE_DAYS} days cannot be submitted` }]);
}
/** One guarded move: only from a state that allows it. */
async function move(Model, schoolId, id, to, set, action, actorId, ctx, reason) {
  const from = Object.entries(CLAIM_TRANSITIONS).filter(([, t]) => t.includes(to)).map(([f]) => f);
  const upd = await Model.findOneAndUpdate({ _id: id, schoolId, status: { $in: from } }, { $set: { status: to, ...set } }, { new: true });
  if (!upd) { const e = await Model.findOne({ _id: id, schoolId }).lean(); if (!e) throw AppError.notFound('Claim not found.'); throw AppError.conflict(`A ${e.status} claim cannot become ${to}.`, 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action, resourceType: Model.modelName.toLowerCase(), resourceId: id, reason, changes: { to, amountMinor: upd.amountMinor } });
  return upd;
}
const noSelf = (doc, actorId, what) => { if (String(doc.createdBy) === String(actorId)) throw AppError.forbidden(`You cannot ${what} your own claim.`, 'SEPARATION_OF_DUTIES'); };

export async function submitReimbursement(schoolId, actorId, body, ctx) {
  const me = await requireOwnStaff(schoolId, actorId, '_id'); await checkDate(schoolId, body.expenseDate);
  const c = await Reimbursement.create({ ...body, schoolId, staffId: me._id, claimNumber: `RB-${pad(await nextSequence(schoolId, 'reimbursement'))}`, createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'reimbursements.submit', resourceType: 'reimbursement', resourceId: c._id, changes: { amountMinor: c.amountMinor, category: c.category } });
  return { data: { claim: c.toObject() } };
}
export async function myReimbursements(schoolId, actorId) { const me = await requireOwnStaff(schoolId, actorId, '_id'); return { data: { claims: await Reimbursement.find({ schoolId, staffId: me._id }).sort({ createdAt: -1 }).limit(100).lean() } }; }
export async function listReimbursements(schoolId, grants, q) {
  const ids = await visibleStaffIds(schoolId, grants); if (ids && !ids.length) return { data: { claims: [] }, meta: emptyPage };
  const extra = { ...(ids && { staffId: { $in: ids } }), ...((q.from || q.to) && { expenseDate: { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: q.to }) } }) };
  const { items, meta } = await listScoped(Reimbursement, schoolId, q, { filterFields: ['status', 'category', 'staffId'], sortFields: ['createdAt', 'expenseDate', 'amountMinor'], defaultSort: '-createdAt', extra });
  return { data: { claims: items }, meta };
}
async function loadReimb(schoolId, grants, id) { const c = await Reimbursement.findOne({ _id: id, schoolId }); if (!c) throw AppError.notFound('Claim not found.'); await assertStaffVisible(schoolId, grants, c.staffId); return c; }
export async function getReimbursement(schoolId, grants, id) { return { data: { claim: (await loadReimb(schoolId, grants, id)).toObject() } }; }
export async function approveReimbursement(schoolId, grants, actorId, id, ctx) { const c = await loadReimb(schoolId, grants, id); noSelf(c, actorId, 'approve'); return { data: { claim: (await move(Reimbursement, schoolId, id, 'approved', { approvedBy: actorId, approvedAt: new Date(), reviewedBy: actorId, reviewedAt: new Date() }, 'reimbursements.approve', actorId, ctx)).toObject() } }; }
export async function rejectReimbursement(schoolId, grants, actorId, id, { reason }, ctx) { const c = await loadReimb(schoolId, grants, id); noSelf(c, actorId, 'reject'); return { data: { claim: (await move(Reimbursement, schoolId, id, 'rejected', { decisionReason: reason, reviewedBy: actorId, reviewedAt: new Date() }, 'reimbursements.reject', actorId, ctx, reason)).toObject() } }; }
export async function payReimbursement(schoolId, grants, actorId, id, { paymentReference }, ctx) { const c = await loadReimb(schoolId, grants, id); noSelf(c, actorId, 'pay'); return { data: { claim: (await move(Reimbursement, schoolId, id, 'paid', { paidBy: actorId, paidAt: new Date(), paymentReference }, 'reimbursements.mark_paid', actorId, ctx)).toObject() } }; }
/** Only the claimant cancels, and only before payment. */
export async function cancelReimbursement(schoolId, actorId, id, ctx) {
  const me = await requireOwnStaff(schoolId, actorId, '_id'); const c = await Reimbursement.findOne({ _id: id, schoolId, staffId: me._id }).lean(); if (!c) throw AppError.notFound('Claim not found.');
  return { data: { claim: (await move(Reimbursement, schoolId, id, 'cancelled', {}, 'reimbursements.cancel', actorId, ctx)).toObject() } };
}
export async function uploadReceipt(schoolId, actorId, id, file, ctx) {
  const me = await requireOwnStaff(schoolId, actorId, '_id'); const c = await Reimbursement.findOne({ _id: id, schoolId, staffId: me._id, status: 'submitted' }).lean();
  if (!c) throw AppError.notFound('Submitted claim not found.');
  const { data } = await storeDocument({ schoolId, actorId, ownerType: 'reimbursement', ownerId: c._id, category: 'receipt', file }, ctx);
  await Reimbursement.updateOne({ _id: id, status: 'submitted' }, { $set: { receiptDocumentId: data.document._id } });
  return { data };
}
export async function submitExpense(schoolId, actorId, body, ctx) {
  await checkDate(schoolId, body.expenseDate);
  const e = await Expense.create({ ...body, schoolId, expenseNumber: `EX-${pad(await nextSequence(schoolId, 'expense'))}`, createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'expenses.submit', resourceType: 'expense', resourceId: e._id, changes: { amountMinor: e.amountMinor, category: e.category } });
  return { data: { expense: e.toObject() } };
}
export async function listExpenses(schoolId, q) {
  const extra = { ...((q.from || q.to) && { expenseDate: { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: q.to }) } }) };
  const { items, meta } = await listScoped(Expense, schoolId, q, { filterFields: ['status', 'category'], searchFields: ['vendorName', 'expenseNumber'], sortFields: ['createdAt', 'expenseDate', 'amountMinor'], defaultSort: '-createdAt', extra });
  return { data: { expenses: items }, meta };
}
async function loadExp(schoolId, id) { const e = await Expense.findOne({ _id: id, schoolId }); if (!e) throw AppError.notFound('Expense not found.'); return e; }
export async function getExpense(schoolId, id) { return { data: { expense: (await loadExp(schoolId, id)).toObject() } }; }
export async function approveExpense(schoolId, actorId, id, ctx) { noSelf(await loadExp(schoolId, id), actorId, 'approve'); return { data: { expense: (await move(Expense, schoolId, id, 'approved', { approvedBy: actorId, approvedAt: new Date(), reviewedBy: actorId, reviewedAt: new Date() }, 'expenses.approve', actorId, ctx)).toObject() } }; }
export async function rejectExpense(schoolId, actorId, id, { reason }, ctx) { noSelf(await loadExp(schoolId, id), actorId, 'reject'); return { data: { expense: (await move(Expense, schoolId, id, 'rejected', { decisionReason: reason, reviewedBy: actorId, reviewedAt: new Date() }, 'expenses.reject', actorId, ctx, reason)).toObject() } }; }
export async function payExpense(schoolId, actorId, id, { paymentReference, paymentMode }, ctx) { noSelf(await loadExp(schoolId, id), actorId, 'pay'); return { data: { expense: (await move(Expense, schoolId, id, 'paid', { paidBy: actorId, paidAt: new Date(), paymentReference, ...(paymentMode && { paymentMode }) }, 'expenses.pay', actorId, ctx)).toObject() } }; }
export async function cancelExpense(schoolId, actorId, id, ctx) { const e = await loadExp(schoolId, id); if (String(e.createdBy) !== String(actorId)) throw AppError.notFound('Expense not found.'); return { data: { expense: (await move(Expense, schoolId, id, 'cancelled', {}, 'expenses.cancel', actorId, ctx)).toObject() } }; }
