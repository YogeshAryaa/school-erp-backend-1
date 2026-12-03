import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, assertSameSchoolRef, changedFields, flattenForSet } from '../../shared/database/scoped.js';
import { nextSequence, pad } from '../../shared/database/counter.js';
import { recordAudit } from '../audit/service.js';
import { Department } from '../departments/model.js';
import { JobRole } from '../jobRoles/model.js';
import { Location } from '../locations/model.js';
import { User } from '../users/model.js';
import { revokeAllSessions } from '../auth/service.js';
import { Staff, StaffStatusEvent } from './model.js';
import { assertStatusChange, scopeToStaffFilter, statusAllowsAccess, wouldCreateCycle } from './rules.js';

const PROFILE_FIELDS = ['firstName', 'lastName', 'dateOfBirth', 'gender', 'contact', 'address', 'jobRoleId', 'departmentId', 'locationId', 'supervisorId', 'employmentType', 'joiningDate', 'probationEndDate', 'qualifications', 'emergencyContacts'];
const LIST_SELECT = 'employeeCode firstName lastName jobRoleId departmentId locationId employmentType status contact.email contact.phone';
const actorOf = (grants) => grants[0]?.actorId;

/** Resolves the caller's staff visibility. Out-of-scope and missing are both 404 for single records. */
export const staffScope = (grants) => scopeToStaffFilter(grants, actorOf(grants));

export async function getVisibleStaff(schoolId, grants, id, select) {
  const scope = staffScope(grants);
  if (scope.mode === 'none') throw AppError.notFound('Staff member not found.');
  const doc = await Staff.findOne({ _id: id, schoolId, ...(scope.mode === 'filter' && scope.filter) }).select(select);
  if (!doc) throw AppError.notFound('Staff member not found.');
  return doc;
}

async function validateRefs(schoolId, body, selfId) {
  if (body.jobRoleId) await assertSameSchoolRef(JobRole, schoolId, body.jobRoleId, 'jobRoleId', { status: 'active' });
  if (body.departmentId) await assertSameSchoolRef(Department, schoolId, body.departmentId, 'departmentId', { status: 'active' });
  if (body.locationId) await assertSameSchoolRef(Location, schoolId, body.locationId, 'locationId', { status: 'active' });
  if (body.supervisorId) {
    await assertSameSchoolRef(Staff, schoolId, body.supervisorId, 'supervisorId', { status: 'active' });
    if (selfId && await wouldCreateCycle(selfId, body.supervisorId, async (sid) => (await Staff.findOne({ _id: sid, schoolId }).select('supervisorId').lean())?.supervisorId)) {
      throw AppError.validation([{ location: 'body', path: 'supervisorId', message: 'This would create a circular reporting line' }]);
    }
  }
}

export async function listStaff(schoolId, grants, query) {
  const scope = staffScope(grants);
  if (scope.mode === 'none') return { data: { staff: [] }, meta: { page: 1, limit: 0, total: 0, totalPages: 0 } };
  const extra = scope.mode === 'filter' ? { $and: [scope.filter] } : {};
  const { items, meta } = await listScoped(Staff, schoolId, query, { filterFields: ['status', 'departmentId', 'jobRoleId', 'employmentType', 'supervisorId'], searchFields: ['firstName', 'lastName', 'employeeCode'], sortFields: ['firstName', 'lastName', 'employeeCode', 'createdAt'], defaultSort: 'firstName', extra, select: LIST_SELECT });
  return { data: { staff: items }, meta };
}
export const getStaff = async (schoolId, grants, id) => ({ data: { staff: (await getVisibleStaff(schoolId, grants, id)).toObject() } });

export async function createStaff(schoolId, actorId, body, ctx) {
  await validateRefs(schoolId, body);
  const employeeCode = body.employeeCode ?? `EMP-${pad(await nextSequence(schoolId, 'employee'), 4)}`;
  const staff = await Staff.create({ ...body, employeeCode, schoolId });
  await recordAudit(ctx, { schoolId, actorId, action: 'staff.create', resourceType: 'staff', resourceId: staff._id, changes: { employeeCode: staff.employeeCode, employmentType: staff.employmentType } });
  return { data: { staff: staff.toObject() } };
}

export async function updateStaff(schoolId, grants, actorId, id, body, ctx) {
  const staff = await getVisibleStaff(schoolId, grants, id);
  if (['terminated', 'exited'].includes(staff.status)) throw AppError.conflict('Records of exited staff are read-only.', 'INVALID_STATE_TRANSITION');
  await validateRefs(schoolId, body, staff._id);
  const before = staff.toObject();
  staff.set(flattenForSet(body));
  await staff.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'staff.update', resourceType: 'staff', resourceId: id, changes: Object.keys(changedFields(before, staff.toObject(), PROFILE_FIELDS)) });
  return { data: { staff: staff.toObject() } };
}

/**
 * Status change with access policy. A person cannot change their own status (separation of duties).
 * Suspension/termination/exit disable the linked login and revoke every session immediately;
 * reactivation re-enables it only if this module disabled it. Terminated staff can never be reactivated.
 */
export async function changeStatus(schoolId, grants, actorId, id, body, ctx) {
  const staff = await getVisibleStaff(schoolId, grants, id);
  if (staff.userId && String(staff.userId) === String(actorId)) throw AppError.forbidden('You cannot change your own employment status.');
  assertStatusChange(staff.status, body.status);
  const from = staff.status;
  let accessAction = 'none';
  if (staff.userId) {
    const user = await User.findOne({ _id: staff.userId, schoolId });
    if (user) {
      if (!statusAllowsAccess(body.status)) {
        if (user.status === 'active') { user.status = 'disabled'; await user.save(); staff.accessDisabledByStatus = true; accessAction = 'disabled'; } else accessAction = 'sessions_revoked';
        await revokeAllSessions(user._id, schoolId, `employment_${body.status}`);
      } else if (staff.accessDisabledByStatus && user.status === 'disabled') {
        user.status = 'active'; await user.save(); staff.accessDisabledByStatus = false; accessAction = 'enabled';
      }
    }
  }
  staff.status = body.status;
  await staff.save();
  await StaffStatusEvent.create({ schoolId, staffId: staff._id, from, to: body.status, reason: body.reason, effectiveDate: body.effectiveDate, accessAction, by: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'staff.status_change', resourceType: 'staff', resourceId: id, reason: body.reason, changes: { from, to: body.status, accessAction } });
  return { data: { staff: staff.toObject(), accessAction } };
}

export async function statusHistory(schoolId, grants, id) {
  const staff = await getVisibleStaff(schoolId, grants, id, '_id');
  return { data: { events: await StaffStatusEvent.find({ schoolId, staffId: staff._id }).sort({ createdAt: -1 }).lean() } };
}

export async function linkUser(schoolId, grants, actorId, id, { userId }, ctx) {
  const staff = await getVisibleStaff(schoolId, grants, id);
  if (!statusAllowsAccess(staff.status)) throw AppError.conflict('Cannot link a login to staff whose status removes access.', 'INVALID_STATE_TRANSITION');
  if (staff.userId) throw AppError.conflict('This staff member already has a linked login.', 'ALREADY_LINKED');
  await assertSameSchoolRef(User, schoolId, userId, 'userId');
  staff.userId = userId;
  try { await staff.save(); } catch (err) { if (err.code === 11000) throw AppError.conflict('That user is already linked to another staff member.', 'ALREADY_LINKED'); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'staff.link_user', resourceType: 'staff', resourceId: id, changes: { userId } });
  return { data: { staff: staff.toObject() } };
}
export { getOr404 };
