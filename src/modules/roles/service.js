import { AppError } from '../../shared/errors/AppError.js';
import { isValidPermission, PERMISSION_CODES } from '../../shared/permissions/catalogue.js';
import { missingForGrant } from '../permissions/service.js';
import { recordAudit } from '../audit/service.js';
import { User } from '../users/model.js';
import { Role } from './model.js';
import { RoleAssignment } from './assignment.model.js';

export const listRoles = (schoolId) => Role.find({ schoolId, status: 'active' }).sort({ key: 1 }).lean();
export const listPermissions = () => PERMISSION_CODES;

export async function setRolePermissions({ schoolId, actorId, access, roleId, permissions, version }, ctx) {
  const role = await Role.findOne({ _id: roleId, schoolId });
  if (!role) throw AppError.notFound('Role not found.');
  if (access.roles.some((r) => r.roleId === String(role._id))) {
    throw AppError.forbidden('You cannot modify a role you currently hold.', 'ROLE_ESCALATION');
  }
  const unique = [...new Set(permissions)];
  const unknown = unique.filter((c) => !isValidPermission(c));
  if (unknown.length) throw AppError.validation([{ location: 'body', path: 'permissions', message: `Unknown codes: ${unknown.join(', ')}` }]);
  const added = unique.filter((c) => !role.permissions.includes(c));
  const lacking = missingForGrant(access.grants, added);
  if (lacking.length) throw AppError.forbidden(`You cannot grant permissions you do not hold: ${lacking.join(', ')}`, 'ROLE_ESCALATION');
  if (version !== undefined && role.__v !== version) throw AppError.conflict('Role was modified by someone else.', 'VERSION_CONFLICT');
  const before = [...role.permissions];
  role.permissions = unique;
  await role.save(); // optimisticConcurrency guards concurrent edits
  await recordAudit(ctx, { schoolId, actorId, action: 'roles.permissions_update', resourceType: 'role', resourceId: role._id,
    changes: { added, removed: before.filter((c) => !unique.includes(c)) } });
  return role.toObject();
}

export async function assignRole({ schoolId, actorId, access, targetUserId, body }, ctx) {
  if (String(targetUserId) === String(actorId)) throw AppError.forbidden('You cannot change your own role assignments.', 'ROLE_ESCALATION');
  const [target, role] = await Promise.all([
    User.findOne({ _id: targetUserId, schoolId }).lean(),
    Role.findOne({ _id: body.roleId, schoolId, status: 'active' }).lean(),
  ]);
  if (!target || !role) throw AppError.notFound('User or role not found.');
  const lacking = missingForGrant(access.grants, role.permissions);
  if (lacking.length) throw AppError.forbidden('You cannot grant a role containing permissions you do not hold.', 'ROLE_ESCALATION');
  const doc = await RoleAssignment.create({
    schoolId, userId: target._id, roleId: role._id, grantedBy: actorId,
    scope: { type: body.scope?.type ?? role.defaultScope, refs: body.scope?.refs ?? [] },
    ...(body.effectiveFrom && { effectiveFrom: body.effectiveFrom }), ...(body.effectiveTo && { effectiveTo: body.effectiveTo }),
  });
  await recordAudit(ctx, { schoolId, actorId, action: 'roles.assign', resourceType: 'role_assignment', resourceId: doc._id,
    changes: { userId: String(target._id), roleKey: role.key, scope: doc.scope.type } });
  return doc.toObject();
}

export async function revokeAssignment({ schoolId, actorId, access, targetUserId, assignmentId, reason }, ctx) {
  if (String(targetUserId) === String(actorId)) throw AppError.forbidden('You cannot change your own role assignments.', 'ROLE_ESCALATION');
  const assignment = await RoleAssignment.findOneAndUpdate(
    { _id: assignmentId, userId: targetUserId, schoolId, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedBy: actorId } }, { new: true }).populate('roleId');
  if (!assignment) throw AppError.notFound('Assignment not found.');
  await recordAudit(ctx, { schoolId, actorId, action: 'roles.revoke', resourceType: 'role_assignment', resourceId: assignment._id, reason,
    changes: { userId: String(targetUserId), roleKey: assignment.roleId?.key } });
  return { revoked: true };
}
