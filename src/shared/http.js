import { asyncHandler } from './utils/asyncHandler.js';
import { ok } from './utils/response.js';
import { authenticate } from '../middleware/authenticate.js';
import { resolveSchoolScope } from '../middleware/resolveSchoolScope.js';
import { requirePermission } from '../middleware/authorize.js';
import { auditContext } from '../middleware/requestContext.js';

/** authenticate -> school scope -> permission. Every school-owned route starts with this. */
export const guard = (...codes) => [authenticate, resolveSchoolScope, requirePermission(...codes)];

/** Thin controller adapter: fn(ctx) returns { data, meta? }. Business logic stays in services. */
export const handler = (fn, { status = 200 } = {}) => asyncHandler(async (req, res) => {
  const { data, meta } = await fn({
    schoolId: req.schoolId, actorId: req.auth.userId, access: req.access, grants: req.matchedGrants,
    ctx: auditContext(req), params: req.params, query: req.query, body: req.body, headers: req.headers, file: req.file,
  });
  return ok(res, data, { status, meta });
});

/** Like handler, but the service returns { buffer, filename } and the response is a PDF download. Same auth context, never cached. */
export const pdfHandler = (fn) => asyncHandler(async (req, res) => {
  const { buffer, filename } = await fn({
    schoolId: req.schoolId, actorId: req.auth.userId, access: req.access, grants: req.matchedGrants,
    ctx: auditContext(req), params: req.params, query: req.query, body: req.body, headers: req.headers,
  });
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  return res.send(buffer);
});
