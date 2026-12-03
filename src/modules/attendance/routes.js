import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

const r = Router();
const id = { params: val.idParams };
r.get('/sessions', ...guard('attendance.read'), v({ query: val.listQuery }), handler(({ schoolId, grants, query }) => s.listSessions(schoolId, grants, query)));
r.post('/sessions', ...guard('attendance.mark'), v({ body: val.sessionBody }), handler(({ schoolId, grants, actorId, body, ctx }) => s.openSession(schoolId, grants, actorId, body, ctx)));
r.get('/sessions/:id', ...guard('attendance.read'), v(id), handler(({ schoolId, grants, params }) => s.getSession(schoolId, grants, params.id)));
r.put('/sessions/:id/records', ...guard('attendance.mark'), v({ ...id, body: val.markBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.markRecords(schoolId, grants, actorId, params.id, body, ctx)));
r.post('/sessions/:id/submit', ...guard('attendance.submit'), v(id), handler(({ schoolId, grants, actorId, params, ctx }) => s.submit(schoolId, grants, actorId, params.id, ctx)));
r.post('/sessions/:id/lock', ...guard('attendance.lock'), v(id), handler(({ schoolId, grants, actorId, params, ctx }) => s.lock(schoolId, grants, actorId, params.id, ctx)));
r.get('/records/:id/corrections', ...guard('attendance.read'), v(id), handler(({ schoolId, grants, params }) => s.listCorrections(schoolId, grants, params.id)));
r.post('/records/:id/corrections', ...guard('attendance.correct'), v({ ...id, body: val.correctionBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.correct(schoolId, grants, actorId, params.id, body, ctx), { status: 201 }));
r.get('/reports', ...guard('attendance.read'), v({ query: val.reportQuery }), handler(({ schoolId, grants, query }) => s.report(schoolId, grants, query)));
export default r;
