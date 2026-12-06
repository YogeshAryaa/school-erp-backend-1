import { AppError } from '../../shared/errors/AppError.js';
import { Staff } from '../staff/model.js';
import { scopeToStaffFilter } from '../staff/rules.js';
import { ownStaffId } from '../academics/teacherScope.js';

/** Which staff the caller may see for HR purposes: school-wide, own department(s), direct reports, or only themselves. */
export async function staffVisibility(schoolId, grants) {
  const actor = grants[0]?.actorId;
  const own = grants.some((g) => g.scope?.type === 'assigned_records') ? await ownStaffId(schoolId, actor) : null;
  return scopeToStaffFilter(grants, actor, own);
}
/** null = everyone; otherwise the list of visible staff ids. */
export async function visibleStaffIds(schoolId, grants) {
  const v = await staffVisibility(schoolId, grants);
  if (v.mode === 'all') return null;
  if (v.mode === 'none') return [];
  return Staff.find({ schoolId, ...v.filter }).distinct('_id');
}
/** Out-of-scope and missing are both 404. */
export async function assertStaffVisible(schoolId, grants, staffId, select = 'userId status departmentId supervisorId') {
  const v = await staffVisibility(schoolId, grants);
  if (v.mode === 'none') throw AppError.notFound('Staff member not found.');
  const s = await Staff.findOne({ _id: staffId, schoolId, ...(v.mode === 'filter' && v.filter) }).select(select).lean();
  if (!s) throw AppError.notFound('Staff member not found.');
  return s;
}
/** The caller's own staff record (HR self-service). */
export async function requireOwnStaff(schoolId, actorId, select = 'userId status departmentId supervisorId') {
  const s = await Staff.findOne({ schoolId, userId: actorId, status: { $in: ['active', 'resigned'] } }).select(select).lean();
  if (!s) throw AppError.conflict('Your login is not linked to an active staff record.', 'NO_STAFF_RECORD');
  return s;
}
