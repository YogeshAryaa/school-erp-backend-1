import { AppError } from '../shared/errors/AppError.js';
import { asyncHandler } from '../shared/utils/asyncHandler.js';
import { getUserAccess } from '../modules/permissions/service.js';
import { recordAudit } from '../modules/audit/service.js';
import { auditContext } from './requestContext.js';

export async function loadAccess(req) {
  req.access ??= await getUserAccess(req.auth.userId, req.auth.schoolId);
  return req.access;
}

/** Allows the request if the user holds ANY of the listed permission codes. Deny by default. */
export const requirePermission = (...codes) => asyncHandler(async (req, res, next) => {
  const access = await loadAccess(req);
  const matched = access.grants.filter((g) => codes.includes(g.code));
  if (!matched.length) {
    await recordAudit(auditContext(req), { schoolId: req.auth.schoolId, actorId: req.auth.userId, action: 'authz.denied',
      resourceType: 'endpoint', resourceId: `${req.method} ${req.baseUrl}${req.path}`, result: 'denied', changes: { required: codes } });
    throw AppError.forbidden();
  }
  // Grants carry the caller identity so scope resolvers (assigned classes, own records) can resolve it without extra plumbing.
  req.matchedGrants = matched.map((g) => ({ ...g, actorId: req.auth.userId, schoolId: req.auth.schoolId }));
  next();
});

/** Attaches access for handlers that only need the caller's own grants (e.g. /me/permissions). */
export const withAccess = asyncHandler(async (req, res, next) => { await loadAccess(req); next(); });
