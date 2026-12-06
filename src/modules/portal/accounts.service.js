import { AppError } from '../../shared/errors/AppError.js';
import { env } from '../../config/env.js';
import { randomToken, hashPassword } from '../../shared/utils/crypto.js';
import { recordAudit } from '../audit/service.js';
import { Guardian } from '../guardians/model.js';
import { Student } from '../students/model.js';
import { User, publicUser } from '../users/model.js';
import { Role } from '../roles/model.js';
import { RoleAssignment } from '../roles/assignment.model.js';
import { issueCredentialToken, revokeAllSessions } from '../auth/service.js';
import { mailer } from '../notifications/mailer.js';

const KINDS = {
  guardian: { Model: Guardian, roleKey: 'PARENT', scope: 'linked_children', ready: (d) => d.status === 'active' },
  student: { Model: Student, roleKey: 'STUDENT', scope: 'own_records', ready: (d) => d.status === 'active' },
};

/**
 * Creates a portal login for a guardian or a student and links it. This is the ONLY way a portal role is assigned; it can only
 * assign the PARENT/STUDENT role (portal access only), so it does not widen anyone's permissions. Activation is by emailed link.
 * Seeing a child still requires a staff-VERIFIED guardian link.
 */
export async function provision(schoolId, actorId, { kind, targetId, email }, ctx) {
  const cfg = KINDS[kind];
  const target = await cfg.Model.findOne({ _id: targetId, schoolId });
  if (!target || !cfg.ready(target)) throw AppError.notFound(`${kind === 'guardian' ? 'Guardian' : 'Student'} not found.`);
  if (target.userId) throw AppError.conflict('This record already has a portal login.', 'ALREADY_LINKED');
  const role = await Role.findOne({ schoolId, key: cfg.roleKey, status: 'active' }).lean();
  if (!role) throw AppError.conflict(`The ${cfg.roleKey} role is missing. Run the seed script.`, 'ROLE_MISSING');
  const name = `${target.firstName} ${target.lastName ?? ''}`.trim();
  let user;
  try { user = await User.create({ schoolId, name, email, status: 'invited', passwordHash: await hashPassword(randomToken(32)), preferredLanguage: target.notificationPreferences?.language ?? 'en' }); }
  catch (err) { if (err.code === 11000) throw AppError.conflict('That email address is already used by another account.', 'EMAIL_IN_USE'); throw err; }
  const claimed = await cfg.Model.findOneAndUpdate({ _id: targetId, schoolId, userId: null }, { $set: { userId: user._id } }, { new: true });
  if (!claimed) { await User.deleteOne({ _id: user._id }); throw AppError.conflict('This record already has a portal login.', 'ALREADY_LINKED'); } // lost a race: undo
  try { await RoleAssignment.create({ schoolId, userId: user._id, roleId: role._id, scope: { type: cfg.scope }, grantedBy: actorId }); }
  catch (err) { await cfg.Model.updateOne({ _id: targetId }, { $unset: { userId: 1 } }); await User.deleteOne({ _id: user._id }); throw err; }
  const token = await issueCredentialToken(user, 72 * 60);
  await mailer.send({ to: email, subject: 'Activate your school portal account', text: `Set your password within 72 hours: ${env.APP_BASE_URL}/reset-password?token=${token}` });
  await recordAudit(ctx, { schoolId, actorId, action: 'portal_accounts.provision', resourceType: kind, resourceId: targetId, changes: { userId: String(user._id), role: cfg.roleKey } });
  return { data: { user: publicUser(user), role: cfg.roleKey } };
}

/** Disables the portal login immediately and ends its sessions. The link is kept for history. */
export async function revoke(schoolId, actorId, { kind, targetId }, ctx) {
  const cfg = KINDS[kind];
  const target = await cfg.Model.findOne({ _id: targetId, schoolId }).select('userId').lean();
  if (!target?.userId) throw AppError.notFound('No portal login for this record.');
  const r = await User.updateOne({ _id: target.userId, schoolId, status: { $ne: 'disabled' } }, { $set: { status: 'disabled' } });
  await revokeAllSessions(target.userId, schoolId, 'portal_access_revoked');
  await recordAudit(ctx, { schoolId, actorId, action: 'portal_accounts.revoke', resourceType: kind, resourceId: targetId, changes: { userId: String(target.userId), disabled: r.modifiedCount } });
  return { data: { revoked: true } };
}
