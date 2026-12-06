import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

const r = Router();
r.get('/', ...guard('guardians.read'), v({ query: val.listQuery }), handler(({ schoolId, query }) => s.listGuardians(schoolId, query)));
r.post('/', ...guard('guardians.create'), v({ body: val.createBody }), handler(({ schoolId, actorId, body, ctx }) => s.createGuardian(schoolId, actorId, body, ctx), { status: 201 }));
r.get('/:id', ...guard('guardians.read'), v({ params: val.idParams }), handler(({ schoolId, params }) => s.getGuardian(schoolId, params.id)));
r.patch('/:id', ...guard('guardians.update'), v({ params: val.idParams, body: val.updateBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateGuardian(schoolId, actorId, params.id, body, ctx)));
export default r;
