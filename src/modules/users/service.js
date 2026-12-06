import { env } from '../../config/env.js';
import { AppError } from '../../shared/errors/AppError.js';
import { randomToken, hashPassword } from '../../shared/utils/crypto.js';
import { getOr404, listScoped, pick, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { issueCredentialToken, revokeAllSessions } from '../auth/service.js';
import { mailer } from '../notifications/mailer.js';
import { User, publicUser } from './model.js';

const EDITABLE = ['name', 'email', 'phone', 'username', 'preferredLanguage'];
const INVITE_TTL_MIN = 72 * 60;

export async function listUsers(schoolId, query) {
  const { items, meta } = await listScoped(User, schoolId, query, { filterFields: ['status'], searchFields: ['name', 'email', 'username'], sortFields: ['name', 'createdAt', 'status'], defaultSort: 'name' });
  return { data: { users: items.map(publicUser) }, meta };
}

export async function getUser(schoolId, id) {
  return { data: { user: publicUser(await getOr404(User, schoolId, id, 'User')) } };
}

/** Creates an invited account with an unusable password; the person sets their own via a single-use activation link. */
export async function createUser(schoolId, actorId, body, ctx) {
  const user = await User.create({ ...pick(body, EDITABLE), schoolId, status: 'invited', passwordHash: await hashPassword(randomToken(32)) });
  if (user.email) {
    const token = await issueCredentialToken(user, INVITE_TTL_MIN);
    await mailer.send({ to: user.email, subject: 'Activate your school account', text: `Set your password within 72 hours: ${env.APP_BASE_URL}/reset-password?token=${token}` });
  }
  await recordAudit(ctx, { schoolId, actorId, action: 'users.create', resourceType: 'user', resourceId: user._id, changes: { fields: Object.keys(pick(body, EDITABLE)), invited: Boolean(user.email) } });
  return { data: { user: publicUser(user) } };
}

export async function updateUser(schoolId, actorId, id, body, ctx) {
  const user = await getOr404(User, schoolId, id, 'User');
  const before = user.toObject();
  user.set(pick(body, EDITABLE));
  await user.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'users.update', resourceType: 'user', resourceId: user._id, changes: Object.keys(changedFields(before, user.toObject(), EDITABLE)) });
  return { data: { user: publicUser(user) } };
}

export async function disableUser(schoolId, actorId, id, ctx) {
  if (String(id) === String(actorId)) throw AppError.forbidden('You cannot disable your own account.');
  const user = await getOr404(User, schoolId, id, 'User');
  if (user.status === 'disabled') throw AppError.conflict('User is already disabled.');
  user.status = 'disabled';
  await user.save();
  const r = await revokeAllSessions(user._id, schoolId, 'account_disabled'); // access ends immediately
  await recordAudit(ctx, { schoolId, actorId, action: 'users.disable', resourceType: 'user', resourceId: user._id, changes: { sessionsRevoked: r.modifiedCount } });
  return { data: { user: publicUser(user) } };
}

export async function enableUser(schoolId, actorId, id, ctx) {
  const user = await getOr404(User, schoolId, id, 'User');
  if (user.status !== 'disabled') throw AppError.conflict('Only disabled users can be enabled.');
  user.status = 'active';
  user.failedLoginCount = 0;
  user.lockUntil = null;
  await user.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'users.enable', resourceType: 'user', resourceId: user._id });
  return { data: { user: publicUser(user) } };
}
