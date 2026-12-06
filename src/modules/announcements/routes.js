import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

const r = Router();
const id = { params: val.idParams };
r.get('/', ...guard('announcements.read'), v({ query: val.listQuery }), handler(({ schoolId, query }) => s.listAnnouncements(schoolId, query)));
r.post('/', ...guard('announcements.create'), v({ body: val.createBody }), handler(({ schoolId, actorId, body, ctx }) => s.createAnnouncement(schoolId, actorId, body, ctx), { status: 201 }));
r.get('/:id', ...guard('announcements.read'), v(id), handler(({ schoolId, params }) => s.getAnnouncement(schoolId, params.id)));
r.patch('/:id', ...guard('announcements.create'), v({ ...id, body: val.updateBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateAnnouncement(schoolId, actorId, params.id, body, ctx)));
r.post('/:id/schedule', ...guard('announcements.publish'), v({ ...id, body: val.scheduleBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.scheduleAnnouncement(schoolId, actorId, params.id, body, ctx)));
r.post('/:id/publish', ...guard('announcements.publish'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.publishAnnouncement(schoolId, actorId, params.id, ctx)));
r.post('/:id/archive', ...guard('announcements.publish'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.archiveAnnouncement(schoolId, actorId, params.id, ctx)));
export default r;
