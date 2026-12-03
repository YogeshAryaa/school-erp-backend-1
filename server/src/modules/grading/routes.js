import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

const r = Router();
r.get('/', ...guard('grading.read'), v({ query: val.listQuery }), handler(({ schoolId, query }) => s.listSchemes(schoolId, query)));
r.post('/', ...guard('grading.manage'), v({ body: val.createBody }), handler(({ schoolId, actorId, body, ctx }) => s.createScheme(schoolId, actorId, body, ctx), { status: 201 }));
r.patch('/:id', ...guard('grading.manage'), v({ params: val.idParams, body: val.updateBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateScheme(schoolId, actorId, params.id, body, ctx)));
r.delete('/:id', ...guard('grading.manage'), v({ params: val.idParams }), handler(({ schoolId, actorId, params, ctx }) => s.archiveScheme(schoolId, actorId, params.id, ctx)));
export default r;
