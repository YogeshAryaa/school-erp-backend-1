import { AppError } from '../../shared/errors/AppError.js';
import { recordAudit } from '../audit/service.js';
import { getVisibleStudent } from './access.js';
import { PickupAuthorization } from './pickup.model.js';

const MAX_ACTIVE = 10;
const view = (p) => ({ id: String(p._id), name: p.name, relationship: p.relationship, phone: p.phone, validFrom: p.validFrom, validTo: p.validTo, active: p.active });

export async function listPickups(schoolId, grants, studentId) {
  const student = await getVisibleStudent(schoolId, grants, studentId);
  const rows = await PickupAuthorization.find({ schoolId, studentId: student._id, active: true }).sort({ createdAt: 1 }).lean();
  return { data: { pickupAuthorizations: rows.map(view) } };
}

export async function addPickup(schoolId, grants, actorId, studentId, body, ctx) {
  const student = await getVisibleStudent(schoolId, grants, studentId);
  if (student.status !== 'active') throw AppError.conflict('Pickup authorizations can only be added for active students.', 'INVALID_STATE_TRANSITION');
  if (await PickupAuthorization.countDocuments({ schoolId, studentId: student._id, active: true }) >= MAX_ACTIVE) throw AppError.conflict(`At most ${MAX_ACTIVE} active pickup persons per student.`, 'LIMIT_REACHED');
  const doc = await PickupAuthorization.create({ ...body, schoolId, studentId: student._id, createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'students.pickup_add', resourceType: 'pickup_authorization', resourceId: doc._id, changes: { studentId } });
  return { data: { pickupAuthorization: view(doc) } };
}

export async function revokePickup(schoolId, grants, actorId, studentId, pickupId, ctx) {
  await getVisibleStudent(schoolId, grants, studentId);
  const doc = await PickupAuthorization.findOneAndUpdate({ _id: pickupId, schoolId, studentId, active: true }, { $set: { active: false, revokedAt: new Date(), revokedBy: actorId } }, { new: true });
  if (!doc) throw AppError.notFound('Pickup authorization not found.');
  await recordAudit(ctx, { schoolId, actorId, action: 'students.pickup_revoke', resourceType: 'pickup_authorization', resourceId: pickupId, changes: { studentId } });
  return { data: { pickupAuthorization: view(doc) } };
}
