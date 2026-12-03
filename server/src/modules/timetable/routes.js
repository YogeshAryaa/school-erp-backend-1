import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

export const periodsRouter = Router();
const p = periodsRouter;
p.get('/', ...guard('timetable.read'), handler(({ schoolId }) => s.listPeriods(schoolId)));
p.post('/', ...guard('timetable.manage'), v({ body: val.periodBody }), handler(({ schoolId, actorId, body, ctx }) => s.createPeriod(schoolId, actorId, body, ctx), { status: 201 }));
p.patch('/:id', ...guard('timetable.manage'), v({ params: val.idParams, body: val.periodUpdate }), handler(({ schoolId, actorId, params, body, ctx }) => s.updatePeriod(schoolId, actorId, params.id, body, ctx)));
p.delete('/:id', ...guard('timetable.manage'), v({ params: val.idParams }), handler(({ schoolId, actorId, params, ctx }) => s.archivePeriod(schoolId, actorId, params.id, ctx)));

const r = Router();
const id = { params: val.idParams };
r.get('/', ...guard('timetable.read'), v({ query: val.listQuery }), handler(({ schoolId, grants, query }) => s.listTimetables(schoolId, grants, query)));
r.post('/', ...guard('timetable.manage'), v({ body: val.createBody }), handler(({ schoolId, actorId, body, ctx }) => s.createDraft(schoolId, actorId, body, ctx), { status: 201 }));
r.get('/mine', ...guard('timetable.read'), v({ query: val.mineQuery }), handler(({ schoolId, grants, query }) => s.myTimetable(schoolId, grants, query)));
r.post('/validate', ...guard('timetable.manage'), v({ body: val.validateBody }), handler(({ schoolId, grants, body }) => s.validateTimetable(schoolId, grants, body.timetableId)));
r.get('/:id', ...guard('timetable.read'), v(id), handler(({ schoolId, grants, params }) => s.getTimetable(schoolId, grants, params.id)));
r.put('/:id/entries', ...guard('timetable.manage'), v({ ...id, body: val.entriesBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.setEntries(schoolId, grants, actorId, params.id, body, ctx)));
r.post('/:id/publish', ...guard('timetable.publish'), v({ ...id, body: val.publishBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.publish(schoolId, grants, actorId, params.id, body, ctx)));
r.post('/:id/new-version', ...guard('timetable.manage'), v(id), handler(({ schoolId, grants, actorId, params, ctx }) => s.newVersion(schoolId, grants, actorId, params.id, ctx), { status: 201 }));
export default r;
