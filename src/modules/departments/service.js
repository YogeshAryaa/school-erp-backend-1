import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, assertSameSchoolRef, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { Staff } from '../staff/model.js';
import { Department } from './model.js';

export const listDepartments = async (schoolId, query) => {
  const { items, meta } = await listScoped(Department, schoolId, query, { filterFields: ['status'], searchFields: ['name', 'code'], sortFields: ['name', 'code'], defaultSort: 'name' });
  return { data: { departments: items }, meta };
};
export async function createDepartment(schoolId, actorId, body, ctx) {
  if (body.headStaffId) await assertSameSchoolRef(Staff, schoolId, body.headStaffId, 'headStaffId', { status: 'active' });
  const d = await Department.create({ ...body, schoolId });
  await recordAudit(ctx, { schoolId, actorId, action: 'departments.create', resourceType: 'department', resourceId: d._id, changes: { code: d.code } });
  return { data: { department: d.toObject() } };
}
export async function updateDepartment(schoolId, actorId, id, body, ctx) {
  const d = await getOr404(Department, schoolId, id, 'Department');
  if (body.headStaffId) await assertSameSchoolRef(Staff, schoolId, body.headStaffId, 'headStaffId', { status: 'active' });
  const before = d.toObject();
  d.set(body);
  await d.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'departments.update', resourceType: 'department', resourceId: id, changes: changedFields(before, d.toObject(), ['name', 'headStaffId']) });
  return { data: { department: d.toObject() } };
}
export async function archiveDepartment(schoolId, actorId, id, ctx) {
  const d = await getOr404(Department, schoolId, id, 'Department');
  if (await Staff.exists({ schoolId, departmentId: d._id, status: { $in: ['active', 'suspended', 'resigned'] } })) throw AppError.conflict('Reassign this department\'s staff first.', 'HAS_ACTIVE_CHILDREN');
  d.status = 'archived';
  await d.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'departments.archive', resourceType: 'department', resourceId: id });
  return { data: { department: d.toObject() } };
}
