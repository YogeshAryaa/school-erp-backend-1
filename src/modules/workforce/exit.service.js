import { AppError } from '../../shared/errors/AppError.js';
import { listScoped } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { hasPermission } from '../permissions/service.js';
import { Staff } from '../staff/model.js';
import { changeStatus } from '../staff/service.js';
import { Asset } from '../facilities/model.js';
import { Task } from '../tasks/model.js';
import { Reimbursement } from '../claims/model.js';
import { LibraryLoan, LibraryFine } from '../library/model.js';
import { assertStaffVisible } from '../hr/access.js';
import { ExitCase } from './model.js';
import { DEFAULT_CLEARANCE, canMoveExit, exitBlockers } from './rules.js';

const hist = (status, by, note) => ({ status, by, at: new Date(), note });
const shape = (c, restricted) => { const o = c.toObject ? c.toObject() : c; if (restricted) return o; const { restrictedReason, ...rest } = o; return rest; };
export async function initiateExit(schoolId, grants, actorId, staffId, body, ctx) {
  const staff = await assertStaffVisible(schoolId, grants, staffId, 'userId status');
  if (staff.userId && String(staff.userId) === String(actorId)) throw AppError.forbidden('You cannot start your own exit process.', 'SEPARATION_OF_DUTIES');
  if (['terminated', 'exited'].includes(staff.status)) throw AppError.conflict('This person has already left.', 'INVALID_STATE_TRANSITION');
  let c; try { c = await ExitCase.create({ ...body, schoolId, staffId, initiatedBy: actorId, clearanceItems: DEFAULT_CLEARANCE.map((i) => ({ ...i, cleared: false })), history: [hist('initiated', actorId)] }); } catch (err) { if (err.code === 11000) throw AppError.conflict('An exit process is already open for this person.', 'ALREADY_EXISTS'); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'exits.initiate', resourceType: 'exit_case', resourceId: c._id, changes: { staffId: String(staffId), exitType: body.exitType } });
  return { data: { exit: shape(c, true) } };
}
export async function listExits(schoolId, access, q) {
  const { items, meta } = await listScoped(ExitCase, schoolId, q, { filterFields: ['status'], sortFields: ['effectiveDate', 'createdAt'], defaultSort: '-createdAt' });
  return { data: { exits: items.map((i) => shape(i, hasPermission(access.grants, 'staff.exit.initiate'))) }, meta };
}
async function blockersFor(schoolId, c) {
  const [openLoans, pendingFines, assetsHeld, pendingClaims, openTasks] = await Promise.all([LibraryLoan.countDocuments({ schoolId, staffId: c.staffId, status: { $in: ['issued', 'overdue'] } }), LibraryFine.countDocuments({ schoolId, staffId: c.staffId, status: 'pending' }), Asset.countDocuments({ schoolId, assignedToStaffId: c.staffId, status: { $in: ['active', 'inRepair'] } }),
    Reimbursement.countDocuments({ schoolId, staffId: c.staffId, status: { $in: ['submitted', 'approved'] } }), Task.countDocuments({ schoolId, assigneeStaffId: c.staffId, status: { $in: ['open', 'in_progress', 'paused'] } })]);
  return exitBlockers({ clearanceItems: c.clearanceItems, openLoans, pendingFines, assetsHeld, pendingClaims, openTasks });
}
export async function getExit(schoolId, access, id) {
  const c = await ExitCase.findOne({ _id: id, schoolId }); if (!c) throw AppError.notFound('Exit case not found.');
  return { data: { exit: shape(c, hasPermission(access.grants, 'staff.exit.initiate')), blockers: await blockersFor(schoolId, c) } };
}
async function move(schoolId, actorId, c, to, set, action, ctx, note) {
  if (!canMoveExit(c.status, to)) throw AppError.conflict(`A ${c.status} exit case cannot become ${to}.`, 'INVALID_STATE_TRANSITION');
  const upd = await ExitCase.findOneAndUpdate({ _id: c._id, schoolId, status: c.status }, { $set: { status: to, ...set }, $push: { history: hist(to, actorId, note) } }, { new: true });
  if (!upd) throw AppError.conflict('The exit case changed concurrently.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action, resourceType: 'exit_case', resourceId: c._id, reason: note, changes: { from: c.status, to } });
  return upd;
}
const load = async (schoolId, id) => { const c = await ExitCase.findOne({ _id: id, schoolId }); if (!c) throw AppError.notFound('Exit case not found.'); return c; };
export const startClearance = async (s, a, id, ctx) => ({ data: { exit: shape(await move(s, a, await load(s, id), 'clearancePending', {}, 'exits.start_clearance', ctx), true) } });
export async function clearItem(schoolId, actorId, id, code, { cleared, note }, ctx) {
  const upd = await ExitCase.findOneAndUpdate({ _id: id, schoolId, status: 'clearancePending', 'clearanceItems.code': code }, { $set: { 'clearanceItems.$.cleared': cleared, 'clearanceItems.$.clearedBy': cleared ? actorId : null, 'clearanceItems.$.clearedAt': cleared ? new Date() : null, 'clearanceItems.$.note': note } }, { new: true });
  if (!upd) throw AppError.conflict('Clearance can only be updated while the exit is in clearance, for a listed item.', 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: 'exits.clear_item', resourceType: 'exit_case', resourceId: id, changes: { code, cleared } });
  return { data: { exit: shape(upd, true) } };
}
/** Approval needs everything cleared AND nothing visibly outstanding, and a different person from whoever started the process. */
export async function approveExit(schoolId, actorId, id, ctx) {
  const c = await load(schoolId, id);
  if (String(c.initiatedBy) === String(actorId)) throw AppError.forbidden('The person who started the exit cannot approve it.', 'SEPARATION_OF_DUTIES');
  const blockers = await blockersFor(schoolId, c); if (blockers.length) { const e = AppError.conflict('The exit cannot be approved yet.', 'EXIT_BLOCKED'); e.details = blockers.map((message) => ({ path: 'clearance', message })); throw e; }
  return { data: { exit: shape(await move(schoolId, actorId, c, 'approved', { approvedBy: actorId, approvedAt: new Date() }, 'exits.approve', ctx), true) } };
}
/** Completing the exit ends employment on the effective date through the guarded staff status change (login disabled, sessions revoked). */
export async function completeExit(schoolId, grants, actorId, id, ctx) {
  const c = await load(schoolId, id); if (c.status !== 'approved') throw AppError.conflict('Only an approved exit can be completed.', 'INVALID_STATE_TRANSITION');
  if (c.effectiveDate > new Date()) throw AppError.conflict('The effective date has not arrived yet.', 'TOO_EARLY');
  const staff = await Staff.findOne({ _id: c.staffId, schoolId }).select('status').lean();
  if (staff && !['terminated', 'exited'].includes(staff.status)) await changeStatus(schoolId, grants, actorId, c.staffId, { status: c.exitType === 'termination' ? 'terminated' : 'exited', reason: `Exit process (${c.exitType})`, effectiveDate: c.effectiveDate }, ctx);
  return { data: { exit: shape(await move(schoolId, actorId, c, 'completed', { accessRevokedAt: new Date(), active: false }, 'exits.complete', ctx), true) } };
}
export async function cancelExit(schoolId, actorId, id, ctx) { const c = await load(schoolId, id); return { data: { exit: shape(await move(schoolId, actorId, c, 'cancelled', { active: false }, 'exits.cancel', ctx), true) } }; }
