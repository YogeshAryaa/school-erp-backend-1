import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

const r = Router();
r.get('/events', ...guard('calendar.read'), v({ query: val.listQuery }), handler(({ schoolId, query }) => s.listEvents(schoolId, query)));
r.post('/events', ...guard('calendar.manage'), v({ body: val.createBody }), handler(({ schoolId, actorId, body, ctx }) => s.createEvent(schoolId, actorId, body, ctx), { status: 201 }));
r.patch('/events/:id', ...guard('calendar.manage'), v({ params: val.idParams, body: val.updateBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateEvent(schoolId, actorId, params.id, body, ctx)));
r.delete('/events/:id', ...guard('calendar.manage'), v({ params: val.idParams }), handler(({ schoolId, actorId, params, ctx }) => s.archiveEvent(schoolId, actorId, params.id, ctx)));
r.get('/working-days', ...guard('calendar.read'), v({ query: val.workingDaysQuery }), handler(({ schoolId, query }) => s.workingDays(schoolId, query)));
export default r;
