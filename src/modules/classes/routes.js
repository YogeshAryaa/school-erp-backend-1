import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

const r = Router();
r.get('/', ...guard('classes.read'), v({ query: val.listQuery }), handler(({ schoolId, query }) => s.listClasses(schoolId, query)));
r.post('/', ...guard('classes.create'), v({ body: val.createBody }), handler(({ schoolId, actorId, body, ctx }) => s.createClass(schoolId, actorId, body, ctx), { status: 201 }));
r.post('/bootstrap-defaults', ...guard('classes.create'), handler(({ schoolId, actorId, ctx }) => s.bootstrapDefaults(schoolId, actorId, ctx)));
r.patch('/:id', ...guard('classes.update'), v({ params: val.idParams, body: val.updateBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateClass(schoolId, actorId, params.id, body, ctx)));
r.delete('/:id', ...guard('classes.archive'), v({ params: val.idParams }), handler(({ schoolId, actorId, params, ctx }) => s.archiveClass(schoolId, actorId, params.id, ctx)));
export default r;
