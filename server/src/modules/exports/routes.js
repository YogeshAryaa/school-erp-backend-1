import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { auditContext } from '../../middleware/requestContext.js';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import { dateOnly, idParams } from '../../shared/validation/common.js';
import * as s from './service.js';

const body = z.object({ exportType: z.enum(['students', 'staff_directory', 'visitor_log', 'library_loans', 'inventory_items', 'audit_logs']), format: z.enum(['csv', 'xlsx', 'pdf']).optional(), filters: z.object({ status: z.string().max(30).optional(), from: dateOnly.optional(), to: dateOnly.optional() }).strict().optional() }).strict();
export const exportsRouter = Router();
exportsRouter.get('/', ...guard('exports.read'), handler(({ schoolId, actorId }) => s.listMine(schoolId, actorId)));
exportsRouter.post('/', ...guard('exports.create'), v({ body }), handler(({ schoolId, actorId, access, body: b, ctx }) => s.createExport(schoolId, actorId, access, b, ctx), { status: 201 }));
/** Redeems a signed, short-lived link: no login needed, because the link itself is the (expiring, single-purpose) credential. */
exportsRouter.get('/download/:token', asyncHandler(async (req, res) => {
  const { buffer, filename, contentType } = await s.download(req.params.token, auditContext(req));
  res.set({ 'Content-Type': contentType, 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }).send(buffer);
}));
exportsRouter.get('/:id', ...guard('exports.read'), v({ params: idParams }), handler(({ schoolId, actorId, params }) => s.getExport(schoolId, actorId, params.id)));
exportsRouter.post('/:id/download-link', ...guard('exports.download'), v({ params: idParams }), handler(({ schoolId, actorId, params, ctx }) => s.issueLink(schoolId, actorId, params.id, ctx)));
