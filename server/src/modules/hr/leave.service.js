import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, changedFields } from '../../shared/database/scoped.js';
import { localDateString, toUtcMidnight } from '../../shared/utils/dates.js';
import { recordAudit } from '../audit/service.js';
import { hasPermission } from '../permissions/service.js';
import { Staff } from '../staff/model.js';
import { notifyUsers, dbReady } from '../notifications/service.js';
import { LeaveType, LeaveBalance, LeaveRequest } from './model.js';
import { hrContext, workingDays, ymd } from './context.js';
import { canMoveLeave, hasBalance, leaveHalfDays } from './rules.js';
import { assertStaffVisible, requireOwnStaff, visibleStaffIds } from './access.js';

const emptyPage = { page: 1, limit: 0, total: 0, totalPages: 0 };
const yearOf = (d) => d.getUTCFullYear();
const hasAllowance = (t) => t.annualAllowanceDays !== null && t.annualAllowanceDays !== undefined;

// ---------------------------------------------------------------- types
export const listLeaveTypes = async (schoolId) => ({ data: { leaveTypes: await LeaveType.find({ schoolId, status: 'active' }).sort({ name: 1 }).lean() } });
export async function createLeaveType(schoolId, actorId, body, ctx) {
  const t = await LeaveType.create({ ...body, schoolId });
  await recordAudit(ctx, { schoolId, actorId, action: 'leave_types.create', resourceType: 'leave_type', resourceId: t._id, changes: { code: t.code } });
  return { data: { leaveType: t.toObject() } };
}
export async function updateLeaveType(schoolId, actorId, id, body, ctx) {
  const t = await getOr404(LeaveType, schoolId, id, 'Leave type'); const before = t.toObject(); t.set(body); await t.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'leave_types.update', resourceType: 'leave_type', resourceId: id, changes: changedFields(before, t.toObject(), ['name', 'paid', 'annualAllowanceDays', 'halfDayAllowed']) });
  return { data: { leaveType: t.toObject() } };
}
export async function archiveLeaveType(schoolId, actorId, id, ctx) {
  const t = await getOr404(LeaveType, schoolId, id, 'Leave type');
  if (await LeaveRequest.exists({ schoolId, leaveTypeId: t._id, status: { $in: ['pending', 'approved'] }, endDate: { $gte: new Date() } })) throw AppError.conflict('Open leave requests use this type.', 'HAS_ACTIVE_CHILDREN');
  t.status = 'archived'; await t.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'leave_types.archive', resourceType: 'leave_type', resourceId: id });
  return { data: { leaveType: t.toObject() } };
}

// ---------------------------------------------------------------- balances (half-days, guarded atomic updates)
const ensureBalance = (schoolId, staffId, type, year) => LeaveBalance.findOneAndUpdate({ schoolId, staffId, leaveTypeId: type._id, year },
  { $setOnInsert: { entitledHalf: Math.round(type.annualAllowanceDays * 2), adjustedHalf: 0, usedHalf: 0 } }, { upsert: true, new: true }).lean();

export async function getBalances(schoolId, grants, access, actorId, { staffId, year }) {
  const me = await requireOwnStaff(schoolId, actorId, '_id').catch(() => null);
  let target = staffId ?? me?._id;
  if (!target) throw AppError.conflict('Your login is not linked to an active staff record.', 'NO_STAFF_RECORD');
  if (!me || String(target) !== String(me._id)) { if (!hasPermission(access.grants, 'hr.leave.read')) throw AppError.forbidden(); await assertStaffVisible(schoolId, grants, target); }
  const y = year ? Number(year) : new Date().getUTCFullYear();
  const types = await LeaveType.find({ schoolId, status: 'active' }).sort({ name: 1 }).lean();
  const docs = new Map((await LeaveBalance.find({ schoolId, staffId: target, year: y }).lean()).map((b) => [String(b.leaveTypeId), b]));
  return { data: { year: y, balances: types.map((t) => {
    const b = docs.get(String(t._id)); const entitled = b?.entitledHalf ?? (hasAllowance(t) ? Math.round(t.annualAllowanceDays * 2) : null);
    return { leaveTypeId: t._id, code: t.code, name: t.name, paid: t.paid, entitledHalfDays: entitled, adjustedHalfDays: b?.adjustedHalf ?? 0, usedHalfDays: b?.usedHalf ?? 0,
      remainingHalfDays: entitled === null ? null : entitled + (b?.adjustedHalf ?? 0) - (b?.usedHalf ?? 0) };
  }) } };
}
export async function adjustBalance(schoolId, grants, actorId, { staffId, leaveTypeId, year, halfDays, reason }, ctx) {
  await assertStaffVisible(schoolId, grants, staffId);
  const type = await LeaveType.findOne({ _id: leaveTypeId, schoolId, status: 'active' }).lean();
  if (!type || !hasAllowance(type)) throw AppError.validation([{ location: 'body', path: 'leaveTypeId', message: 'Leave type does not exist or has no allowance to adjust' }]);
  await ensureBalance(schoolId, staffId, type, year);
  const b = await LeaveBalance.findOneAndUpdate({ schoolId, staffId, leaveTypeId, year, $expr: { $gte: [{ $add: ['$entitledHalf', '$adjustedHalf', halfDays] }, '$usedHalf'] } }, { $inc: { adjustedHalf: halfDays } }, { new: true });
  if (!b) throw AppError.conflict('The adjustment would leave less than has already been used.', 'ADJUSTMENT_REJECTED');
  await recordAudit(ctx, { schoolId, actorId, action: 'leave_balances.adjust', resourceType: 'leave_balance', resourceId: b._id, reason, changes: { staffId: String(staffId), halfDays } });
  return { data: { balance: b.toObject() } };
}

// ---------------------------------------------------------------- requests
async function notifyStaff(schoolId, staffId, key) {
  if (!dbReady()) return;
  const s = await Staff.findOne({ _id: staffId, schoolId }).select('userId').lean();
  if (s?.userId) await notifyUsers({ schoolId, userIds: [String(s.userId)], templateKey: 'leave_decision', dedupeKey: key });
}

/** Approves a pending request: atomic claim, then a GUARDED balance deduction; if the balance fails the claim is undone. */
async function approveRequest(req, { actorId, auto = false, note }) {
  const type = await LeaveType.findOne({ _id: req.leaveTypeId, schoolId: req.schoolId }).lean();
  const claimed = await LeaveRequest.findOneAndUpdate({ _id: req._id, status: 'pending' }, { $set: { status: 'approved', decidedBy: actorId ?? null, decidedAt: new Date(), decisionNote: note, autoApproved: auto } }, { new: true });
  if (!claimed) throw AppError.conflict('The request was already decided.', 'INVALID_STATE_TRANSITION');
  if (type && hasAllowance(type)) {
    const year = yearOf(req.startDate); await ensureBalance(req.schoolId, req.staffId, type, year);
    const b = await LeaveBalance.findOneAndUpdate({ schoolId: req.schoolId, staffId: req.staffId, leaveTypeId: type._id, year, $expr: { $lte: [{ $add: ['$usedHalf', req.halfDays] }, { $add: ['$entitledHalf', '$adjustedHalf'] }] } }, { $inc: { usedHalf: req.halfDays } }, { new: true });
    if (!b) { await LeaveRequest.updateOne({ _id: req._id }, { $set: { status: 'pending', autoApproved: false }, $unset: { decidedBy: 1, decidedAt: 1 } }); throw AppError.conflict('Insufficient leave balance.', 'INSUFFICIENT_BALANCE'); }
    await LeaveRequest.updateOne({ _id: req._id }, { $set: { balanceApplied: true } });
  }
  return LeaveRequest.findById(req._id).lean();
}

export async function createRequest(schoolId, grants, access, actorId, body, ctx) {
  const type = await LeaveType.findOne({ _id: body.leaveTypeId, schoolId, status: 'active' }).lean();
  if (!type) throw AppError.validation([{ location: 'body', path: 'leaveTypeId', message: 'Leave type does not exist in this school' }]);
  const me = await requireOwnStaff(schoolId, actorId, '_id userId').catch(() => null);
  const onBehalf = body.staffId && (!me || String(body.staffId) !== String(me._id));
  let staffId;
  if (onBehalf) { if (!hasPermission(access.grants, 'hr.leave.manage')) throw AppError.forbidden('You can only request leave for yourself.'); await assertStaffVisible(schoolId, grants, body.staffId); staffId = body.staffId; }
  else { if (!me) throw AppError.conflict('Your login is not linked to an active staff record.', 'NO_STAFF_RECORD'); staffId = me._id; }
  const hr = await hrContext(schoolId); const today = toUtcMidnight(localDateString(new Date(), hr.tz));
  const earliest = onBehalf ? new Date(today.getTime() - 30 * 86400000) : today;
  if (body.startDate < earliest) throw AppError.validation([{ location: 'body', path: 'startDate', message: onBehalf ? 'HR can backdate leave by at most 30 days' : 'Leave cannot start in the past' }]);
  if (body.halfDay !== 'none' && (!type.halfDayAllowed || body.startDate.getTime() !== body.endDate.getTime())) throw AppError.validation([{ location: 'body', path: 'halfDay', message: 'A half day needs a single date and a leave type that allows half days' }]);
  const days = await workingDays(schoolId, hr, body.startDate, body.endDate);
  const halfDays = leaveHalfDays({ workingDays: days, halfDay: body.halfDay });
  if (halfDays === null || halfDays === 0) throw AppError.validation([{ location: 'body', path: 'startDate', message: halfDays === 0 ? 'The dates contain no working days' : 'A half day must fall on a working day' }]);
  if (!hr.policy.allowOverlappingLeave && await LeaveRequest.exists({ schoolId, staffId, status: { $in: ['pending', 'approved'] }, startDate: { $lte: body.endDate }, endDate: { $gte: body.startDate } })) throw AppError.conflict('This overlaps another leave request.', 'LEAVE_OVERLAP');
  if (hasAllowance(type)) {
    const b = await LeaveBalance.findOne({ schoolId, staffId, leaveTypeId: type._id, year: yearOf(body.startDate) }).lean();
    if (!hasBalance({ entitledHalf: b?.entitledHalf ?? Math.round(type.annualAllowanceDays * 2), adjustedHalf: b?.adjustedHalf ?? 0, usedHalf: b?.usedHalf ?? 0 }, halfDays)) throw AppError.conflict('Insufficient leave balance.', 'INSUFFICIENT_BALANCE');
  }
  let req = await LeaveRequest.create({ schoolId, staffId, leaveTypeId: type._id, startDate: body.startDate, endDate: body.endDate, halfDay: body.halfDay, halfDays, reason: body.reason, requestedBy: actorId });
  const needsApproval = hr.approvals.leave?.required ?? false;
  await recordAudit(ctx, { schoolId, actorId, action: 'leave.request', resourceType: 'leave_request', resourceId: req._id, changes: { staffId: String(staffId), halfDays, needsApproval } });
  if (!needsApproval && !onBehalf) { // school policy: leave is handled directly (no approval step) for the person's own requests
    req = await approveRequest(req, { actorId: null, auto: true });
    await recordAudit(ctx, { schoolId, actorId, action: 'leave.auto_approve', resourceType: 'leave_request', resourceId: req._id });
  }
  return { data: { request: req.toObject?.() ?? req } };
}

async function loadVisible(schoolId, grants, id) {
  const r = await LeaveRequest.findOne({ _id: id, schoolId });
  if (!r) throw AppError.notFound('Leave request not found.');
  const staff = await assertStaffVisible(schoolId, grants, r.staffId);
  return { r, staff };
}

/** The approver cannot be the person taking leave, nor the person who filed the request. */
export async function decide(schoolId, grants, actorId, id, decision, note, ctx) {
  const { r, staff } = await loadVisible(schoolId, grants, id);
  if (staff.userId && String(staff.userId) === String(actorId)) throw AppError.forbidden('You cannot decide your own leave.', 'SEPARATION_OF_DUTIES');
  if (String(r.requestedBy) === String(actorId)) throw AppError.forbidden('A request must be decided by someone other than the person who filed it.', 'SEPARATION_OF_DUTIES');
  if (!canMoveLeave(r.status, decision === 'approve' ? 'approved' : 'rejected')) throw AppError.conflict(`A ${r.status} request cannot be ${decision === 'approve' ? 'approved' : 'rejected'}.`, 'INVALID_STATE_TRANSITION');
  let out;
  if (decision === 'approve') out = await approveRequest(r, { actorId, note });
  else {
    out = await LeaveRequest.findOneAndUpdate({ _id: id, status: 'pending' }, { $set: { status: 'rejected', decidedBy: actorId, decidedAt: new Date(), decisionNote: note } }, { new: true }).lean();
    if (!out) throw AppError.conflict('The request was already decided.', 'INVALID_STATE_TRANSITION');
  }
  await recordAudit(ctx, { schoolId, actorId, action: `leave.${decision}`, resourceType: 'leave_request', resourceId: id, reason: note });
  await notifyStaff(schoolId, r.staffId, `leave:${id}:${decision}`);
  return { data: { request: out } };
}

/** Cancel: pending any time; approved only before it starts (the balance is given back). */
export async function cancel(schoolId, grants, access, actorId, id, ctx) {
  const r = await LeaveRequest.findOne({ _id: id, schoolId });
  if (!r) throw AppError.notFound('Leave request not found.');
  const me = await requireOwnStaff(schoolId, actorId, '_id').catch(() => null);
  const own = me && String(me._id) === String(r.staffId);
  if (!own) { if (!hasPermission(access.grants, 'hr.leave.manage')) throw AppError.notFound('Leave request not found.'); await assertStaffVisible(schoolId, grants, r.staffId); }
  const hr = await hrContext(schoolId); const today = toUtcMidnight(localDateString(new Date(), hr.tz));
  if (r.status === 'approved' && r.startDate <= today) throw AppError.conflict('This leave has already started.', 'LEAVE_STARTED');
  const from = r.status;
  if (!canMoveLeave(from, 'cancelled')) throw AppError.conflict(`A ${from} request cannot be cancelled.`, 'INVALID_STATE_TRANSITION');
  const c = await LeaveRequest.findOneAndUpdate({ _id: id, status: from }, { $set: { status: 'cancelled', decidedBy: actorId, decidedAt: new Date() } }, { new: true });
  if (!c) throw AppError.conflict('The request changed concurrently.', 'VERSION_CONFLICT');
  if (c.balanceApplied) await LeaveBalance.updateOne({ schoolId, staffId: c.staffId, leaveTypeId: c.leaveTypeId, year: yearOf(c.startDate), usedHalf: { $gte: c.halfDays } }, { $inc: { usedHalf: -c.halfDays } });
  await recordAudit(ctx, { schoolId, actorId, action: 'leave.cancel', resourceType: 'leave_request', resourceId: id, changes: { from } });
  return { data: { request: c.toObject() } };
}

export async function listRequests(schoolId, grants, query) {
  const ids = await visibleStaffIds(schoolId, grants);
  if (ids && !ids.length) return { data: { requests: [] }, meta: emptyPage };
  const extra = { ...((query.from || query.to) && { startDate: { ...(query.to && { $lte: query.to }) }, endDate: { ...(query.from && { $gte: query.from }) } }), ...(ids && { staffId: { $in: ids } }) };
  const { items, meta } = await listScoped(LeaveRequest, schoolId, query, { filterFields: ['staffId', 'status'], sortFields: ['startDate', 'createdAt'], defaultSort: '-startDate', extra });
  return { data: { requests: items }, meta };
}
export async function myRequests(schoolId, actorId) {
  const me = await requireOwnStaff(schoolId, actorId, '_id');
  return { data: { requests: await LeaveRequest.find({ schoolId, staffId: me._id }).sort({ startDate: -1 }).limit(100).lean() } };
}
export { ymd };
