import { AppError } from '../shared/errors/AppError.js';

/**
 * The school is ALWAYS taken from the authenticated session, never from the client.
 * A client-supplied schoolId that differs is rejected rather than silently ignored.
 */
export function resolveSchoolScope(req, res, next) {
  const claimed = [req.params?.schoolId, req.query?.schoolId, req.body?.schoolId].filter(Boolean).map(String);
  if (claimed.some((id) => id !== req.auth.schoolId)) return next(AppError.forbidden('Cross-school access is not permitted.', 'CROSS_SCHOOL_ACCESS'));
  req.schoolId = req.auth.schoolId;
  return next();
}
