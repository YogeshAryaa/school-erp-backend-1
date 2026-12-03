import { AppError } from '../../shared/errors/AppError.js';
import { listScoped, assertSameSchoolRef } from '../../shared/database/scoped.js';
import { nextSequence, pad } from '../../shared/database/counter.js';
import { recordAudit } from '../audit/service.js';
import { Staff } from '../staff/model.js';
import { JobRole } from '../jobRoles/model.js';
import { Location } from '../locations/model.js';
import { notifyUsers, dbReady } from '../notifications/service.js';
import { usersWithRoles } from '../transport/alerts.js';
import { Asset, WorkOrder } from './model.js';
import { buildOrderFilter, canMoveOrder, needsVerification } from './rules.js';
import { postTransaction } from './inventory.service.js';
import { syncRepairState } from './asset.service.js';

const OPEN = ['reported', 'triaged', 'assigned', 'inProgress', 'awaitingParts'];
const invalid = (path, message) => AppError.validation([{ location: 'body', path, message }]);
const hist = (status, by, note) => ({ status, by, at: new Date(), note });
async function visibility(schoolId, grants) {
  const userId = grants[0]?.actorId;
  const me = await Staff.findOne({ schoolId, userId, status: { $in: ['active', 'resigned'] } }).select('_id').lean();
  const reportIds = grants.some((g) => g.scope?.type === 'assigned_records') && me ? await Staff.distinct('_id', { schoolId, supervisorId: me._id }) : [];
  return { me, userId, scope: buildOrderFilter(grants, { userId, meId: me?._id ?? null, reportIds }) };
}
async function load(schoolId, grants, id) {
  const { me, userId, scope } = await visibility(schoolId, grants);
  const o = await WorkOrder.findOne({ _id: id, schoolId, ...(scope.mode === 'filter' && scope.filter) });
  if (!o) throw AppError.notFound('Work order not found.');
  return { order: o, me, userId };
}
async function alertMaintenance(schoolId, key) {
  if (!dbReady()) return;
  try { await notifyUsers({ schoolId, userIds: await usersWithRoles(schoolId, ['MAINTENANCE_SUPERVISOR', 'SCHOOL_ADMIN']), templateKey: 'facility_alert', dedupeKey: key }); } catch { /* best effort */ }
}
/** One guarded status move, with history. */
async function move(schoolId, actorId, order, to, set, action, ctx, note) {
  if (!canMoveOrder(order.status, to)) throw AppError.conflict(`A ${order.status} work order cannot become ${to}.`, 'INVALID_STATE_TRANSITION');
  const upd = await WorkOrder.findOneAndUpdate({ _id: order._id, schoolId, status: order.status }, { $set: { status: to, ...set }, $push: { history: hist(to, actorId, note) } }, { new: true });
  if (!upd) throw AppError.conflict('The work order changed concurrently.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action, resourceType: 'work_order', resourceId: order._id, reason: note, changes: { from: order.status, to } });
  return upd;
}
const assertTechnician = (order, me) => { if (!me || !order.assignedTechnicianId || String(order.assignedTechnicianId) !== String(me._id)) throw AppError.forbidden('This work order is not assigned to you.'); };

export async function listOrders(schoolId, grants, q) {
  const { scope } = await visibility(schoolId, grants);
  const extra = scope.mode === 'filter' ? { $and: [scope.filter] } : {};
  if (q.overdue) { extra.status = { $in: OPEN }; extra.targetDate = { $lt: new Date() }; }
  const { items, meta } = await listScoped(WorkOrder, schoolId, q, { filterFields: ['status', 'priority', 'category', 'assetId'], searchFields: ['title', 'orderNumber'], sortFields: ['createdAt', 'targetDate', 'priority'], defaultSort: '-createdAt', extra });
  return { data: { workOrders: items }, meta };
}
export async function getOrder(schoolId, grants, id) { return { data: { workOrder: (await load(schoolId, grants, id)).order.toObject() } }; }
/** Anyone can report; the request arrives untriaged. Critical priority is set by triage, never by the reporter. */
export async function reportOrder(schoolId, actorId, body, ctx) {
  if (body.assetId) { const a = await Asset.findOne({ _id: body.assetId, schoolId }).select('status locationId').lean(); if (!a) throw invalid('assetId', 'Asset does not exist in this school'); if (['retired', 'disposed'].includes(a.status)) throw AppError.conflict('That asset has been retired.', 'INVALID_STATE_TRANSITION'); body.locationId ??= a.locationId ?? undefined; }
  if (body.locationId) await assertSameSchoolRef(Location, schoolId, body.locationId, 'locationId', { status: 'active' });
  const me = await Staff.findOne({ schoolId, userId: actorId }).select('_id').lean();
  const o = await WorkOrder.create({ ...body, schoolId, orderNumber: `WO-${pad(await nextSequence(schoolId, 'work_order'), 5)}`, reportedBy: actorId, reportedByStaffId: me?._id ?? null, requiresVerification: needsVerification({ priority: body.priority ?? 'normal' }), history: [hist('reported', actorId)] });
  await recordAudit(ctx, { schoolId, actorId, action: 'work_orders.report', resourceType: 'work_order', resourceId: o._id, changes: { orderNumber: o.orderNumber } });
  if (o.priority === 'high') await alertMaintenance(schoolId, `wo:${o._id}:reported`);
  return { data: { workOrder: o.toObject() } };
}
export async function triageOrder(schoolId, grants, actorId, id, body, ctx) {
  const { order } = await load(schoolId, grants, id);
  const set = { priority: body.priority, safetyCritical: body.safetyCritical, requiresVerification: needsVerification(body), ...(body.category && { category: body.category }), ...(body.targetDate && { targetDate: body.targetDate }) };
  const upd = await move(schoolId, actorId, order, 'triaged', set, 'work_orders.triage', ctx);
  if (body.priority === 'critical' || body.safetyCritical) await alertMaintenance(schoolId, `wo:${id}:critical`);
  return { data: { workOrder: upd.toObject() } };
}
export async function assignOrder(schoolId, grants, actorId, id, { technicianStaffId, targetDate }, ctx) {
  const { order } = await load(schoolId, grants, id);
  const tech = await Staff.findOne({ _id: technicianStaffId, schoolId, status: 'active' }).select('jobRoleId userId').lean();
  if (!tech) throw invalid('technicianStaffId', 'The technician does not exist or is not active');
  if (!(await JobRole.exists({ _id: tech.jobRoleId, schoolId, category: 'maintenance' }))) throw invalid('technicianStaffId', 'The technician must hold a maintenance job role');
  const upd = await move(schoolId, actorId, order, 'assigned', { assignedTechnicianId: technicianStaffId, ...(targetDate && { targetDate }) }, 'work_orders.assign', ctx);
  if (tech.userId && dbReady()) await notifyUsers({ schoolId, userIds: [String(tech.userId)], templateKey: 'task_assigned', dedupeKey: `wo:${id}:assigned:${upd.history.length}` });
  return { data: { workOrder: upd.toObject() } };
}
/** Start work, or resume after waiting for parts. Marks the asset as in repair. */
export async function startOrder(schoolId, grants, actorId, id, ctx) {
  const { order, me } = await load(schoolId, grants, id); assertTechnician(order, me);
  const upd = await move(schoolId, actorId, order, 'inProgress', {}, 'work_orders.start', ctx);
  await syncRepairState(schoolId, order.assetId);
  return { data: { workOrder: upd.toObject() } };
}
export async function awaitParts(schoolId, grants, actorId, id, { note }, ctx) {
  const { order, me } = await load(schoolId, grants, id); assertTechnician(order, me);
  return { data: { workOrder: (await move(schoolId, actorId, order, 'awaitingParts', {}, 'work_orders.await_parts', ctx, note)).toObject() } };
}
/**
 * Completion by the assigned technician. Materials used are issued from inventory first (guarded, never negative); if a later item or the
 * status change fails, the issues already made are returned, so stock and the work order never disagree.
 */
export async function completeOrder(schoolId, grants, actorId, id, body, ctx) {
  const { order, me } = await load(schoolId, grants, id); assertTechnician(order, me);
  if (order.status !== 'inProgress') throw AppError.conflict('Only work in progress can be completed.', 'INVALID_STATE_TRANSITION');
  const done = [];
  const undo = async () => { for (const d of done) await postTransaction(schoolId, actorId, { itemId: d.itemId, transactionType: 'return', quantity: d.quantity, reason: 'Rolled back: work order not completed', referenceType: 'work_order', referenceId: order._id }, ctx).catch(() => {}); };
  try {
    for (const m of body.materialsUsed ?? []) { await postTransaction(schoolId, actorId, { itemId: m.itemId, transactionType: 'issue', quantity: m.quantity, referenceType: 'work_order', referenceId: order._id, eventKey: `wo-${order._id}-${m.itemId}` }, ctx); done.push(m); }
    const upd = await move(schoolId, actorId, order, 'completed', { completedAt: new Date(), completedBy: actorId, completionNotes: body.completionNotes, ...(body.costMinor !== undefined && { costMinor: body.costMinor }), ...(body.materialsUsed && { materials: body.materialsUsed }) }, 'work_orders.complete', ctx, body.completionNotes);
    await syncRepairState(schoolId, order.assetId);
    return { data: { workOrder: upd.toObject(), awaitingVerification: upd.requiresVerification } };
  } catch (err) { await undo(); throw err; }
}
/** Verification by someone other than the technician. A failed check reopens the work with notes. */
export async function verifyOrder(schoolId, grants, actorId, id, body, ctx) {
  const { order, me } = await load(schoolId, grants, id);
  if (order.status !== 'completed') throw AppError.conflict('Only completed work can be verified.', 'INVALID_STATE_TRANSITION');
  if (!order.requiresVerification) throw AppError.conflict('This work order does not require verification.', 'INVALID_STATE_TRANSITION');
  if ((me && String(me._id) === String(order.assignedTechnicianId)) || String(order.completedBy) === String(actorId)) throw AppError.forbidden('You cannot verify work you did yourself.', 'SEPARATION_OF_DUTIES');
  const pass = body.result === 'pass';
  const upd = await move(schoolId, actorId, order, pass ? 'verified' : 'inProgress', { verifiedBy: actorId, verifiedAt: new Date(), verificationResult: body.result, ...(!pass && { reopenCount: order.reopenCount + 1 }) }, `work_orders.verify_${body.result}`, ctx, body.notes);
  await syncRepairState(schoolId, order.assetId);
  return { data: { workOrder: upd.toObject() } };
}
export async function cancelOrder(schoolId, grants, actorId, id, { reason }, ctx) {
  const { order } = await load(schoolId, grants, id);
  const upd = await move(schoolId, actorId, order, 'cancelled', {}, 'work_orders.cancel', ctx, reason);
  await syncRepairState(schoolId, order.assetId);
  return { data: { workOrder: upd.toObject() } };
}
