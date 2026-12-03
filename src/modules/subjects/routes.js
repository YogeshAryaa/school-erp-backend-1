import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

const r = Router();
r.get('/', ...guard('subjects.read'), v({ query: val.listQuery }), handler(({ schoolId, query }) => s.listSubjects(schoolId, query)));
r.post('/', ...guard('subjects.create'), v({ body: val.createBody }), handler(({ schoolId, actorId, body, ctx }) => s.createSubject(schoolId, actorId, body, ctx), { status: 201 }));
r.patch('/:id', ...guard('subjects.update'), v({ params: val.idParams, body: val.updateBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateSubject(schoolId, actorId, params.id, body, ctx)));
r.delete('/:id', ...guard('subjects.archive'), v({ params: val.idParams }), handler(({ schoolId, actorId, params, ctx }) => s.archiveSubject(schoolId, actorId, params.id, ctx)));
export default r;
