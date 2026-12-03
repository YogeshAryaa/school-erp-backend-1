import { env } from '../../config/env.js';
import { AppError } from '../../shared/errors/AppError.js';
import { randomToken, sha256, hashPassword, verifyPassword, burnPasswordCheck } from '../../shared/utils/crypto.js';
import { School } from '../schools/model.js';
import { User, publicUser } from '../users/model.js';
import { Session } from './session.model.js';
import { PasswordResetToken } from './resetToken.model.js';
import { signAccessToken } from './tokens.js';
import { recordAudit } from '../audit/service.js';
import { mailer } from '../notifications/mailer.js';

const minutes = (n) => n * 60 * 1000;
const days = (n) => n * 24 * 60 * 60 * 1000;

async function resolveSchool(schoolCode) {
  return School.findOne({ code: (schoolCode ?? env.DEFAULT_SCHOOL_CODE).toLowerCase(), status: 'active' }).lean();
}

async function findByIdentifier(schoolId, identifier) {
  const id = identifier.toLowerCase();
  return User.findOne({ schoolId, $or: [{ email: id }, { username: id }, { phone: identifier }] }).select('+passwordHash');
}

async function issueSession(user, ctx) {
  const refreshToken = randomToken();
  const session = await Session.create({
    schoolId: user.schoolId, userId: user._id, refreshTokenHash: sha256(refreshToken),
    userAgent: (ctx.userAgent ?? '').slice(0, 300), ip: ctx.ip ?? '', expiresAt: new Date(Date.now() + days(env.REFRESH_TOKEN_TTL_DAYS)),
  });
  const accessToken = signAccessToken({ userId: user._id, sessionId: session._id, schoolId: user.schoolId });
  return { accessToken, refreshToken, expiresIn: env.ACCESS_TOKEN_TTL_MIN * 60, sessionId: String(session._id) };
}

export async function login({ identifier, password, schoolCode }, ctx) {
  const invalid = () => AppError.unauthorized('Identifier or password is incorrect.', 'INVALID_CREDENTIALS');
  const school = await resolveSchool(schoolCode);
  if (!school) { await burnPasswordCheck(password); throw invalid(); }
  const user = await findByIdentifier(school._id, identifier);
  if (!user) {
    await burnPasswordCheck(password);
    await recordAudit(ctx, { schoolId: school._id, action: 'auth.login', resourceType: 'user', result: 'failure', reason: 'unknown_identifier' });
    throw invalid();
  }
  if (user.lockUntil && user.lockUntil > new Date()) {
    await recordAudit(ctx, { schoolId: school._id, actorId: user._id, action: 'auth.login', resourceType: 'user', resourceId: user._id, result: 'denied', reason: 'locked' });
    throw AppError.tooMany('Account is temporarily locked. Try again later.', 'ACCOUNT_LOCKED');
  }
  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    const updated = await User.findByIdAndUpdate(user._id, { $inc: { failedLoginCount: 1 } }, { new: true }).lean();
    if (updated.failedLoginCount >= env.LOGIN_MAX_FAILED) {
      await User.updateOne({ _id: user._id }, { $set: { lockUntil: new Date(Date.now() + minutes(env.LOCKOUT_MINUTES)), failedLoginCount: 0 } });
    }
    await recordAudit(ctx, { schoolId: school._id, actorId: user._id, action: 'auth.login', resourceType: 'user', resourceId: user._id, result: 'failure', reason: 'bad_password' });
    throw invalid();
  }
  if (user.status !== 'active') {
    await recordAudit(ctx, { schoolId: school._id, actorId: user._id, action: 'auth.login', resourceType: 'user', resourceId: user._id, result: 'denied', reason: 'disabled' });
    throw AppError.forbidden('Account is disabled.', 'ACCOUNT_DISABLED');
  }
  await User.updateOne({ _id: user._id }, { $set: { failedLoginCount: 0, lockUntil: null, lastLoginAt: new Date() } });
  const tokens = await issueSession(user, ctx);
  await recordAudit(ctx, { schoolId: school._id, actorId: user._id, action: 'auth.login', resourceType: 'session', resourceId: tokens.sessionId });
  return { ...tokens, user: publicUser(user) };
}

/** Rotates the refresh credential. Presenting an already-rotated credential revokes the whole session (theft signal). */
export async function refresh(refreshToken, ctx) {
  const bad = () => AppError.unauthorized('Refresh credential is invalid, expired or already used.', 'REFRESH_INVALID');
  if (!refreshToken) throw bad();
  const hash = sha256(refreshToken);
  const now = new Date();
  const next = randomToken();
  const rotated = await Session.findOneAndUpdate(
    { refreshTokenHash: hash, revokedAt: null, expiresAt: { $gt: now } },
    { $set: { refreshTokenHash: sha256(next), previousRefreshTokenHash: hash, lastUsedAt: now } },
    { new: true },
  );
  if (!rotated) {
    const reused = await Session.findOneAndUpdate({ previousRefreshTokenHash: hash, revokedAt: null }, { $set: { revokedAt: now, revokedReason: 'refresh_reuse_detected' } });
    if (reused) await recordAudit(ctx, { schoolId: reused.schoolId, actorId: reused.userId, action: 'auth.refresh_reuse', resourceType: 'session', resourceId: reused._id, result: 'denied' });
    throw bad();
  }
  const user = await User.findOne({ _id: rotated.userId, schoolId: rotated.schoolId, status: 'active' }).lean();
  if (!user) { await Session.updateOne({ _id: rotated._id }, { $set: { revokedAt: now, revokedReason: 'user_inactive' } }); throw bad(); }
  const accessToken = signAccessToken({ userId: user._id, sessionId: rotated._id, schoolId: user.schoolId });
  return { accessToken, refreshToken: next, expiresIn: env.ACCESS_TOKEN_TTL_MIN * 60, user: publicUser(user) };
}

export async function logout(auth, ctx) {
  await Session.updateOne({ _id: auth.sessionId, schoolId: auth.schoolId, revokedAt: null }, { $set: { revokedAt: new Date(), revokedReason: 'logout' } });
  await recordAudit(ctx, { schoolId: auth.schoolId, actorId: auth.userId, action: 'auth.logout', resourceType: 'session', resourceId: auth.sessionId });
}

export async function revokeAllSessions(userId, schoolId, reason, { exceptSessionId } = {}) {
  const filter = { userId, schoolId, revokedAt: null };
  if (exceptSessionId) filter._id = { $ne: exceptSessionId };
  return Session.updateMany(filter, { $set: { revokedAt: new Date(), revokedReason: reason } });
}

export async function logoutAll(auth, ctx) {
  const r = await revokeAllSessions(auth.userId, auth.schoolId, 'logout_all');
  await recordAudit(ctx, { schoolId: auth.schoolId, actorId: auth.userId, action: 'auth.logout_all', resourceType: 'user', resourceId: auth.userId, changes: { revoked: r.modifiedCount } });
}

export async function listSessions(auth) {
  const rows = await Session.find({ userId: auth.userId, schoolId: auth.schoolId, revokedAt: null, expiresAt: { $gt: new Date() } })
    .sort({ lastUsedAt: -1 }).select('userAgent ip createdAt lastUsedAt expiresAt').lean();
  return rows.map((s) => ({ id: String(s._id), userAgent: s.userAgent, ip: s.ip, createdAt: s.createdAt, lastUsedAt: s.lastUsedAt, expiresAt: s.expiresAt, current: String(s._id) === auth.sessionId }));
}

export async function updateMe(auth, patch, ctx) {
  const allowed = {};
  if (patch.name !== undefined) allowed.name = patch.name;
  if (patch.preferredLanguage !== undefined) allowed.preferredLanguage = patch.preferredLanguage;
  const user = await User.findOneAndUpdate({ _id: auth.userId, schoolId: auth.schoolId }, { $set: allowed }, { new: true }).lean();
  await recordAudit(ctx, { schoolId: auth.schoolId, actorId: auth.userId, action: 'auth.profile_update', resourceType: 'user', resourceId: auth.userId, changes: { fields: Object.keys(allowed) } });
  return publicUser(user);
}

export async function changePassword(auth, { currentPassword, newPassword }, ctx) {
  const user = await User.findOne({ _id: auth.userId, schoolId: auth.schoolId }).select('+passwordHash');
  if (!(await verifyPassword(currentPassword, user.passwordHash))) throw AppError.badRequest('Current password is incorrect.', 'INVALID_CREDENTIALS');
  if (await verifyPassword(newPassword, user.passwordHash)) throw AppError.validation([{ location: 'body', path: 'newPassword', message: 'New password must differ from the current password' }]);
  user.passwordHash = await hashPassword(newPassword);
  user.passwordChangedAt = new Date();
  await user.save();
  await revokeAllSessions(auth.userId, auth.schoolId, 'password_changed', { exceptSessionId: auth.sessionId });
  await recordAudit(ctx, { schoolId: auth.schoolId, actorId: auth.userId, action: 'auth.password_change', resourceType: 'user', resourceId: auth.userId });
}

/** Creates a single-use credential token (reset or invitation) and invalidates older ones for the user. */
export async function issueCredentialToken(user, ttlMinutes) {
  await PasswordResetToken.updateMany({ userId: user._id, usedAt: null }, { $set: { usedAt: new Date() } });
  const token = randomToken(32);
  await PasswordResetToken.create({ schoolId: user.schoolId, userId: user._id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + minutes(ttlMinutes)) });
  return token;
}

/** Always resolves identically so callers cannot learn whether an account exists. */
export async function forgotPassword({ identifier, schoolCode }, ctx) {
  const school = await resolveSchool(schoolCode);
  const user = school ? await findByIdentifier(school._id, identifier) : null;
  if (user && user.status === 'active' && user.email) {
    const token = await issueCredentialToken(user, env.RESET_TOKEN_TTL_MIN);
    await mailer.send({ to: user.email, subject: 'Reset your password', text: `Use this link within ${env.RESET_TOKEN_TTL_MIN} minutes: ${env.APP_BASE_URL}/reset-password?token=${token}` });
    await recordAudit(ctx, { schoolId: user.schoolId, actorId: user._id, action: 'auth.password_reset_requested', resourceType: 'user', resourceId: user._id });
  } else {
    await burnPasswordCheck(identifier);
  }
}

export async function resetPassword({ token, newPassword }, ctx) {
  const bad = () => AppError.badRequest('Reset credential is invalid, expired or already used.', 'RESET_TOKEN_INVALID');
  // Atomic consume => single use even under concurrent requests.
  const record = await PasswordResetToken.findOneAndUpdate(
    { tokenHash: sha256(token), usedAt: null, expiresAt: { $gt: new Date() } }, { $set: { usedAt: new Date() } }, { new: true });
  if (!record) throw bad();
  const user = await User.findOne({ _id: record.userId, schoolId: record.schoolId });
  if (!user || !['active', 'invited'].includes(user.status)) throw bad(); // 'invited' = first-time activation
  const activating = user.status === 'invited';
  user.status = 'active';
  user.passwordHash = await hashPassword(newPassword);
  user.passwordChangedAt = new Date();
  user.failedLoginCount = 0;
  user.lockUntil = null;
  await user.save();
  await revokeAllSessions(user._id, user.schoolId, 'password_reset');
  await recordAudit(ctx, { schoolId: user.schoolId, actorId: user._id, action: activating ? 'auth.account_activated' : 'auth.password_reset', resourceType: 'user', resourceId: user._id });
}
