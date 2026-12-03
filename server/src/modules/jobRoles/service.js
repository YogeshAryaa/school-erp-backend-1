import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { Staff } from '../staff/model.js';
import { JobRole, DEFAULT_JOB_ROLES } from './model.js';

export const listJobRoles = async (schoolId, query) => {
  const { items, meta } = await listScoped(JobRole, schoolId, query, { filterFields: ['category', 'status'], searchFields: ['name', 'code'], sortFields: ['name', 'code', 'category'], defaultSort: 'name' });
  return { data: { jobRoles: items }, meta };
};
export async function createJobRole(schoolId, actorId, body, ctx) {
  const r = await JobRole.create({ ...body, schoolId });
  await recordAudit(ctx, { schoolId, actorId, action: 'job_roles.create', resourceType: 'job_role', resourceId: r._id, changes: { code: r.code } });
  return { data: { jobRole: r.toObject() } };
}
export async function bootstrapDefaults(schoolId, actorId, ctx) {
  const have = new Set((await JobRole.find({ schoolId }).select('code').lean()).map((r) => r.code));
  const missing = DEFAULT_JOB_ROLES.filter((r) => !have.has(r.code)).map((r) => ({ ...r, schoolId }));
  if (missing.length) await JobRole.insertMany(missing);
  await recordAudit(ctx, { schoolId, actorId, action: 'job_roles.bootstrap_defaults', resourceType: 'job_role', changes: { created: missing.length } });
  return { data: { created: missing.length, alreadyPresent: DEFAULT_JOB_ROLES.length - missing.length } };
}
export async function updateJobRole(schoolId, actorId, id, body, ctx) {
  const r = await getOr404(JobRole, schoolId, id, 'Job role');
  const before = r.toObject();
  r.set(body);
  await r.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'job_roles.update', resourceType: 'job_role', resourceId: id, changes: changedFields(before, r.toObject(), ['name', 'category', 'canTeach']) });
  return { data: { jobRole: r.toObject() } };
}
export async function archiveJobRole(schoolId, actorId, id, ctx) {
  const r = await getOr404(JobRole, schoolId, id, 'Job role');
  if (await Staff.exists({ schoolId, jobRoleId: r._id, status: { $in: ['active', 'suspended', 'resigned'] } })) throw AppError.conflict('Staff still hold this job role.', 'HAS_ACTIVE_CHILDREN');
  r.status = 'archived';
  await r.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'job_roles.archive', resourceType: 'job_role', resourceId: id });
  return { data: { jobRole: r.toObject() } };
}
