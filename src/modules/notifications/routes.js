import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { ok } from '../../shared/utils/response.js';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveSchoolScope } from '../../middleware/resolveSchoolScope.js';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { listQueryShape, idParams } from '../../shared/validation/common.js';
import * as s from './service.js';

const r = Router();
const mine = [authenticate, resolveSchoolScope]; // every authenticated user manages only their OWN notifications; no permission code needed
const wrap = (fn) => asyncHandler(async (req, res) => { const { data, meta } = await fn(req); return ok(res, data, { meta }); });
r.get('/', ...mine, v({ query: z.object({ ...listQueryShape, unread: z.enum(['true', 'false']).optional() }).strict() }), wrap((req) => s.listMine(req.schoolId, req.auth.userId, req.query)));
r.post('/read-all', ...mine, wrap((req) => s.markAllRead(req.schoolId, req.auth.userId)));
r.get('/preferences', ...mine, wrap((req) => s.getPreferences(req.schoolId, req.auth.userId)));
r.put('/preferences', ...mine, v({ body: z.object({ inApp: z.boolean().optional(), email: z.boolean().optional(), sms: z.boolean().optional() }).strict().refine((b) => Object.keys(b).length > 0, 'Provide at least one field') }), wrap((req) => s.setPreferences(req.schoolId, req.auth.userId, req.body)));
r.post('/:id/read', ...mine, v({ params: idParams }), wrap((req) => s.markRead(req.schoolId, req.auth.userId, req.params.id)));
export default r;
