import mongoose from 'mongoose';
import { AppError } from '../shared/errors/AppError.js';
import { asyncHandler } from '../shared/utils/asyncHandler.js';
import { verifyAccessToken } from '../modules/auth/tokens.js';
import { Session } from '../modules/auth/session.model.js';
import { User } from '../modules/users/model.js';

/** Verifies the bearer token, then re-checks session and user state in the database on EVERY request (revocation is immediate). */
export const authenticate = asyncHandler(async (req, res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw AppError.unauthorized();
  let payload;
  try { payload = verifyAccessToken(header.slice(7)); } catch { throw AppError.unauthorized('Access token is invalid or expired.', 'TOKEN_INVALID'); }
  const { sub: userId, sid: sessionId, sch: schoolId } = payload;
  if (![userId, sessionId, schoolId].every((v) => mongoose.isValidObjectId(v))) throw AppError.unauthorized('Access token is invalid.', 'TOKEN_INVALID');

  const session = await Session.findOne({ _id: sessionId, userId, schoolId, revokedAt: null, expiresAt: { $gt: new Date() } }).lean();
  if (!session) throw AppError.unauthorized('Session is no longer valid.', 'SESSION_REVOKED');
  const user = await User.findOne({ _id: userId, schoolId, status: 'active' }).lean();
  if (!user) throw AppError.unauthorized('Session is no longer valid.', 'SESSION_REVOKED');

  req.auth = { userId: String(user._id), schoolId: String(user.schoolId), sessionId: String(session._id), user };
  next();
});
