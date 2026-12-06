import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

const r = Router();
const id = { params: val.idParams };
r.get('/', ...guard('academic_sessions.read'), v({ query: val.listQuery }), handler(({ schoolId, query }) => s.listSessions(schoolId, query)));
r.post('/', ...guard('academic_sessions.create'), v({ body: val.createBody }), handler(({ schoolId, actorId, body, ctx }) => s.createSession(schoolId, actorId, body, ctx), { status: 201 }));
r.get('/:id', ...guard('academic_sessions.read'), v(id), handler(({ schoolId, params }) => s.getSession(schoolId, params.id)));
r.patch('/:id', ...guard('academic_sessions.update'), v({ ...id, body: val.updateBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateSession(schoolId, actorId, params.id, body, ctx)));
r.post('/:id/activate', ...guard('academic_sessions.update'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.activateSession(schoolId, actorId, params.id, ctx)));
r.post('/:id/close', ...guard('academic_sessions.close'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.closeSession(schoolId, actorId, params.id, ctx)));
r.post('/:id/archive', ...guard('academic_sessions.update'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.archiveSession(schoolId, actorId, params.id, ctx)));
export default r;
