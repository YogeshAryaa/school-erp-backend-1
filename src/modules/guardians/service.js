import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, pick, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { getVisibleStudent } from '../students/access.js';
import { Guardian, StudentGuardian } from './model.js';

const G_FIELDS = ['firstName', 'lastName', 'phone', 'email', 'occupation', 'address', 'notificationPreferences'];
const L_FIELDS = ['relationship', 'isPrimary', 'isEmergencyContact', 'canViewFees', 'canViewResults'];

export const listGuardians = async (schoolId, query) => {
  const { items, meta } = await listScoped(Guardian, schoolId, query, { filterFields: ['status'], searchFields: ['firstName', 'lastName', 'phone', 'email'], sortFields: ['firstName', 'createdAt'], defaultSort: 'firstName' });
  return { data: { guardians: items }, meta };
};
export const getGuardian = async (schoolId, id) => ({ data: { guardian: (await getOr404(Guardian, schoolId, id, 'Guardian')).toObject() } });

export async function createGuardian(schoolId, actorId, body, ctx) {
  const g = await Guardian.create({ ...body, schoolId });
  await recordAudit(ctx, { schoolId, actorId, action: 'guardians.create', resourceType: 'guardian', resourceId: g._id });
  return { data: { guardian: g.toObject() } };
}
export async function updateGuardian(schoolId, actorId, id, body, ctx) {
  const g = await getOr404(Guardian, schoolId, id, 'Guardian');
  const before = g.toObject();
  g.set(pick(body, G_FIELDS));
  await g.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'guardians.update', resourceType: 'guardian', resourceId: id, changes: Object.keys(changedFields(before, g.toObject(), G_FIELDS)) });
  return { data: { guardian: g.toObject() } };
}

export async function listStudentGuardians(schoolId, grants, studentId, { includeRevoked = false } = {}) {
  const student = await getVisibleStudent(schoolId, grants, studentId);
  const links = await StudentGuardian.find({ schoolId, studentId: student._id, ...(!includeRevoked && { active: true }) }).sort({ isPrimary: -1, createdAt: 1 }).lean();
  const guardians = await Guardian.find({ schoolId, _id: { $in: links.map((l) => l.guardianId) } }).lean();
  const byId = new Map(guardians.map((g) => [String(g._id), g]));
  return { data: { guardians: links.map((l) => ({ link: l, guardian: byId.get(String(l.guardianId)) ?? null })) } };
}

const demoteOthers = (schoolId, studentId, exceptLinkId) =>
  StudentGuardian.updateMany({ schoolId, studentId, active: true, isPrimary: true, ...(exceptLinkId && { _id: { $ne: exceptLinkId } }) }, { $set: { isPrimary: false } });

/** Links an existing guardian (siblings share one record) or creates one inline. The first guardian becomes primary automatically. */
export async function linkGuardian(schoolId, grants, actorId, studentId, body, ctx) {
  const student = await getVisibleStudent(schoolId, grants, studentId);
  if (student.status === 'archived') throw AppError.conflict('Archived students are read-only.', 'INVALID_STATE_TRANSITION');
  const guardian = body.guardianId
    ? await Guardian.findOne({ _id: body.guardianId, schoolId, status: 'active' })
    : await Guardian.create({ ...body.guardian, schoolId });
  if (!guardian) throw AppError.validation([{ location: 'body', path: 'guardianId', message: 'Guardian does not exist in this school' }]);
  const hasPrimary = await StudentGuardian.exists({ schoolId, studentId: student._id, active: true, isPrimary: true });
  const isPrimary = body.isPrimary ?? !hasPrimary;
  if (isPrimary) await demoteOthers(schoolId, student._id);
  let link;
  try {
    link = await StudentGuardian.create({ schoolId, studentId: student._id, guardianId: guardian._id, ...pick(body, L_FIELDS), isPrimary });
  } catch (err) {
    if (err.code === 11000) throw AppError.conflict('This guardian is already linked to the student (or a primary guardian was set concurrently).', 'ALREADY_LINKED');
    throw err;
  }
  await recordAudit(ctx, { schoolId, actorId, action: 'guardians.link', resourceType: 'student_guardian', resourceId: link._id, changes: { studentId, guardianId: String(guardian._id), relationship: link.relationship, isPrimary } });
  return { data: { link: link.toObject(), guardian: guardian.toObject() } };
}

async function getActiveLink(schoolId, studentId, linkId) {
  const link = await StudentGuardian.findOne({ _id: linkId, schoolId, studentId, active: true });
  if (!link) throw AppError.notFound('Guardian link not found.');
  return link;
}

export async function updateLink(schoolId, grants, actorId, studentId, linkId, body, ctx) {
  await getVisibleStudent(schoolId, grants, studentId);
  const link = await getActiveLink(schoolId, studentId, linkId);
  const before = link.toObject();
  if (body.isPrimary) await demoteOthers(schoolId, studentId, link._id);
  link.set(pick(body, L_FIELDS));
  try { await link.save(); } catch (err) { if (err.code === 11000) throw AppError.conflict('Primary guardian changed concurrently.', 'VERSION_CONFLICT'); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'guardians.link_update', resourceType: 'student_guardian', resourceId: linkId, changes: changedFields(before, link.toObject(), L_FIELDS) });
  return { data: { link: link.toObject() } };
}

/** Revocation keeps the row (history); the guardian immediately loses linked-child access. */
export async function revokeLink(schoolId, grants, actorId, studentId, linkId, ctx) {
  await getVisibleStudent(schoolId, grants, studentId);
  const link = await StudentGuardian.findOneAndUpdate({ _id: linkId, schoolId, studentId, active: true }, { $set: { active: false, isPrimary: false, revokedAt: new Date(), revokedBy: actorId } }, { new: true });
  if (!link) throw AppError.notFound('Guardian link not found.');
  await recordAudit(ctx, { schoolId, actorId, action: 'guardians.link_revoke', resourceType: 'student_guardian', resourceId: linkId, changes: { studentId } });
  return { data: { link: link.toObject() } };
}

export async function verifyLink(schoolId, grants, actorId, studentId, linkId, ctx) {
  await getVisibleStudent(schoolId, grants, studentId);
  const link = await getActiveLink(schoolId, studentId, linkId);
  if (link.verifiedAt) throw AppError.conflict('Relationship is already verified.', 'NO_CHANGE');
  link.verifiedAt = new Date();
  link.verifiedBy = actorId;
  await link.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'guardians.link_verify', resourceType: 'student_guardian', resourceId: linkId, changes: { studentId } });
  return { data: { link: link.toObject() } };
}

export { linkBody as linkBodySchema, updateLinkBody as updateLinkSchema } from './validation.js';
