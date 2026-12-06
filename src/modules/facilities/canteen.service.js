import mongoose from 'mongoose';
import { AppError } from '../../shared/errors/AppError.js';
import { listScoped, assertSameSchoolRef } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { Location } from '../locations/model.js';
import { CanteenCheck, WorkOrder, InventoryItem, Asset } from './model.js';
import { canReviewAs, checkOutcome } from './rules.js';
import { notifyUsers, dbReady } from '../notifications/service.js';
import { usersWithRoles } from '../transport/alerts.js';
import { schoolToday } from '../../shared/utils/dates.js';
import { getSchoolTimezone } from '../schools/timezone.js';

const oid = (id) => new mongoose.Types.ObjectId(String(id));
/** The checklist decides: any failed item records the check as FAILED and it can never be reviewed as simply passed. */
export async function submitCheck(schoolId, actorId, body, ctx) {
  if (body.locationId) await assertSameSchoolRef(Location, schoolId, body.locationId, 'locationId', { status: 'active' });
  const status = checkOutcome(body.checklist);
  const c = await CanteenCheck.create({ ...body, schoolId, status, hasFailures: status === 'failed', recordedBy: actorId, occurredAt: new Date() });
  await recordAudit(ctx, { schoolId, actorId, action: 'canteen_checks.submit', resourceType: 'canteen_check', resourceId: c._id, changes: { checkType: c.checkType, status } });
  if (status === 'failed' && dbReady()) { try { await notifyUsers({ schoolId, userIds: await usersWithRoles(schoolId, ['PRINCIPAL', 'SCHOOL_ADMIN']), templateKey: 'facility_alert', dedupeKey: `canteen:${c._id}:failed` }); } catch { /* best effort */ } }
  return { data: { check: c.toObject() } };
}
export async function listChecks(schoolId, q) {
  const extra = { ...((q.from || q.to) && { occurredAt: { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: new Date(q.to.getTime() + 86399999) }) } }) };
  const { items, meta } = await listScoped(CanteenCheck, schoolId, q, { filterFields: ['status', 'checkType'], sortFields: ['occurredAt'], defaultSort: '-occurredAt', extra });
  return { data: { checks: items }, meta };
}
export async function reviewCheck(schoolId, actorId, id, { outcome, note }, ctx) {
  const c = await CanteenCheck.findOne({ _id: id, schoolId }); if (!c) throw AppError.notFound('Check not found.');
  if ((c.status !== 'submitted' && c.status !== 'failed') || c.reviewedBy) throw AppError.conflict('This check was already reviewed.', 'INVALID_STATE_TRANSITION');
  if (String(c.recordedBy) === String(actorId)) throw AppError.forbidden('You cannot review your own check.', 'SEPARATION_OF_DUTIES');
  if (!canReviewAs(c.hasFailures, outcome)) throw AppError.conflict('A check with failed items cannot be marked as passed.', 'CHECK_HAS_FAILURES');
  const upd = await CanteenCheck.findOneAndUpdate({ _id: id, schoolId, reviewedBy: { $exists: false } }, { $set: { status: outcome, reviewedBy: actorId, reviewedAt: new Date(), reviewNote: note } }, { new: true });
  if (!upd) throw AppError.conflict('This check was already reviewed.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: 'canteen_checks.review', resourceType: 'canteen_check', resourceId: id, reason: note, changes: { outcome } });
  return { data: { check: upd.toObject() } };
}
export async function closeCheck(schoolId, actorId, id, { note }, ctx) {
  const upd = await CanteenCheck.findOneAndUpdate({ _id: id, schoolId, status: { $in: ['failed', 'correctiveActionRequired'] }, reviewedBy: { $exists: true } }, { $set: { status: 'closed', reviewNote: note } }, { new: true });
  if (!upd) throw AppError.conflict('Only a reviewed check that needed corrective action can be closed.', 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: 'canteen_checks.close', resourceType: 'canteen_check', resourceId: id, reason: note });
  return { data: { check: upd.toObject() } };
}
/** Facilities overview for a period: work orders (status, overdue, cost), stock alerts, warranties, canteen results. */
export async function facilitiesSummary(schoolId, { from, to }) {
  const today = schoolToday(await getSchoolTimezone(schoolId)); const range = { $gte: from, $lte: new Date(to.getTime() + 86399999) }; const sid = oid(schoolId);
  const [orders, overdue, low, warranty, checks] = await Promise.all([
    WorkOrder.aggregate([{ $match: { schoolId: sid, createdAt: range } }, { $group: { _id: { status: '$status', category: '$category' }, n: { $sum: 1 }, cost: { $sum: { $ifNull: ['$costMinor', 0] } } } }]),
    WorkOrder.countDocuments({ schoolId, status: { $in: ['reported', 'triaged', 'assigned', 'inProgress', 'awaitingParts'] }, targetDate: { $lt: today } }),
    InventoryItem.countDocuments({ schoolId, status: 'active', $expr: { $lte: ['$stock', '$reorderLevel'] } }),
    Asset.countDocuments({ schoolId, status: { $in: ['active', 'inRepair'] }, warrantyExpiry: { $gte: today, $lte: new Date(today.getTime() + 60 * 86400000) } }),
    CanteenCheck.aggregate([{ $match: { schoolId: sid, occurredAt: range } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
  ]);
  const byStatus = {}; const costByCategory = {};
  for (const o of orders) { byStatus[o._id.status] = (byStatus[o._id.status] ?? 0) + o.n; costByCategory[o._id.category] = (costByCategory[o._id.category] ?? 0) + o.cost; }
  return { data: { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), workOrders: { byStatus, overdue, costMinorByCategory: costByCategory }, inventory: { lowStockItems: low }, assets: { warrantyExpiringIn60Days: warranty }, canteenChecks: Object.fromEntries(checks.map((c) => [c._id, c.n])) } };
}
