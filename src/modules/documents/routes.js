import { Router } from 'express';
import multer from 'multer';
import { env } from '../../config/env.js';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { ok } from '../../shared/utils/response.js';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveSchoolScope } from '../../middleware/resolveSchoolScope.js';
import { withAccess } from '../../middleware/authorize.js';
import { auditContext } from '../../middleware/requestContext.js';
import { createLimiter } from '../../middleware/rateLimiter.js';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

export const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: env.DOC_MAX_MB * 1024 * 1024, files: 1, fields: 5 } });
/** authenticate -> school scope -> load access. Document permissions depend on the owner type, so services check them. */
export const docGuard = [authenticate, resolveSchoolScope, withAccess];

const base = (req) => ({ schoolId: req.schoolId, actorId: req.auth.userId, access: req.access });
const ctxOf = auditContext;

/** Multipart upload: fixed owner (from URL) or generic owner (from body). */
export const uploadHandler = (fixedOwnerType) => asyncHandler(async (req, res) => {
  const { data } = await s.uploadDocument({ ...base(req), ownerType: fixedOwnerType ?? req.body.ownerType, ownerId: fixedOwnerType ? req.params.id : req.body.ownerId, category: req.body.category, file: req.file }, ctxOf(req));
  return ok(res, data, { status: 201 });
});
export const listHandler = (ownerType) => handler(({ schoolId, access, params, query }) => s.listDocuments({ schoolId, access, ownerType: ownerType ?? query.ownerType, ownerId: ownerType ? params.id : query.ownerId }));

const r = Router();
r.post('/', ...docGuard, upload.single('file'), v({ body: val.uploadBody }), uploadHandler());
r.get('/', ...docGuard, v({ query: val.listQuery }), listHandler());
r.post('/:id/verify', ...docGuard, v({ params: val.idParams }), handler(({ schoolId, actorId, access, params, ctx }) => s.reviewDocument({ schoolId, actorId, access, id: params.id, decision: 'verified' }, ctx)));
r.post('/:id/reject', ...docGuard, v({ params: val.idParams, body: val.rejectBody }), handler(({ schoolId, actorId, access, params, body, ctx }) => s.reviewDocument({ schoolId, actorId, access, id: params.id, decision: 'rejected', reason: body.reason }, ctx)));
r.post('/:id/download-link', ...docGuard, v({ params: val.idParams }), handler(({ schoolId, actorId, access, params, ctx }) => s.createDownloadLink({ schoolId, actorId, access, id: params.id }, ctx)));
// Token-credentialed download: no session, short-lived, audited, rate limited.
r.get('/download/:token', createLimiter({ windowMs: 60_000, max: 60 }), v({ params: val.tokenParams }), asyncHandler(async (req, res) => {
  const { buffer, mimeType, filename } = await s.redeemDownload(req.params.token, auditContext(req));
  res.set({ 'Content-Type': mimeType, 'Content-Disposition': `attachment; filename="${filename.replace(/"/g, '')}"`, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
  res.send(buffer);
}));
export default r;
