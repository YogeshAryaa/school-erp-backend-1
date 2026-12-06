import { Router } from 'express';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { ok } from '../../shared/utils/response.js';
import { auditContext } from '../../middleware/requestContext.js';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import { upload } from '../documents/routes.js';
import * as s from './service.js';
import * as sch from './schedule.service.js';
import * as val from './validation.js';

const id = { params: val.idParams };

export const templatesRouter = Router();
const t = templatesRouter;
t.get('/', ...guard('tasks.templates.read'), v({ query: val.templateList }), handler(({ schoolId, query }) => s.listTemplates(schoolId, query)));
t.post('/', ...guard('tasks.templates.manage'), v({ body: val.templateBody }), handler(({ schoolId, actorId, body, ctx }) => s.createTemplate(schoolId, actorId, body, ctx), { status: 201 }));
t.patch('/:id', ...guard('tasks.templates.manage'), v({ ...id, body: val.templateUpdate }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateTemplate(schoolId, actorId, params.id, body, ctx)));
t.delete('/:id', ...guard('tasks.templates.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.archiveTemplate(schoolId, actorId, params.id, ctx)));

export const schedulesRouter = Router();
const sc = schedulesRouter;
sc.get('/', ...guard('tasks.templates.read'), handler(({ schoolId, query }) => sch.listSchedules(schoolId, query)));
sc.post('/', ...guard('tasks.templates.manage'), v({ body: val.scheduleBody }), handler(({ schoolId, actorId, body, ctx }) => sch.createSchedule(schoolId, actorId, body, ctx), { status: 201 }));
sc.post('/:id/pause', ...guard('tasks.templates.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => sch.pauseSchedule(schoolId, actorId, params.id, ctx)));
sc.post('/:id/resume', ...guard('tasks.templates.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => sch.resumeSchedule(schoolId, actorId, params.id, ctx)));
sc.post('/:id/end', ...guard('tasks.templates.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => sch.endSchedule(schoolId, actorId, params.id, ctx)));

const r = Router();
r.get('/', ...guard('tasks.read'), v({ query: val.listQuery }), handler(({ schoolId, grants, query }) => s.listTasks(schoolId, grants, query)));
r.get('/overdue', ...guard('tasks.read'), v({ query: val.listQuery.omit({ overdue: true }).strict() }), handler(({ schoolId, grants, query }) => s.listTasks(schoolId, grants, { ...query, overdue: 'true' })));
r.get('/mine', ...guard('tasks.execute'), handler(({ schoolId, actorId }) => s.myTasks(schoolId, actorId)));
r.post('/', ...guard('tasks.create'), v({ body: val.createBody }), handler(({ schoolId, grants, actorId, body, ctx }) => s.createTask(schoolId, grants, actorId, body, ctx), { status: 201 }));
r.post('/reports', ...guard('tasks.report'), v({ body: val.reportBody }), handler(({ schoolId, actorId, body, ctx }) => s.reportProblem(schoolId, actorId, body, ctx), { status: 201 }));
r.get('/:id', ...guard('tasks.read', 'tasks.execute', 'tasks.report'), v(id), handler(({ schoolId, grants, params }) => s.getTask(schoolId, grants, params.id)));
r.post('/:id/assign', ...guard('tasks.assign'), v({ ...id, body: val.assignBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.assignTask(schoolId, grants, actorId, params.id, body, ctx)));
r.post('/:id/claim', ...guard('tasks.execute'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.claimTask(schoolId, actorId, params.id, ctx)));
r.post('/:id/start', ...guard('tasks.execute'), v(id), handler(({ schoolId, grants, actorId, params, ctx }) => s.startTask(schoolId, grants, actorId, params.id, ctx)));
r.post('/:id/pause', ...guard('tasks.execute'), v({ ...id, body: val.pauseBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.pauseTask(schoolId, grants, actorId, params.id, body, ctx)));
r.post('/:id/resume', ...guard('tasks.execute'), v(id), handler(({ schoolId, grants, actorId, params, ctx }) => s.resumeTask(schoolId, grants, actorId, params.id, ctx)));
r.put('/:id/checklist', ...guard('tasks.execute'), v({ ...id, body: val.checklistBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.updateChecklist(schoolId, grants, actorId, params.id, body, ctx)));
r.post('/:id/complete', ...guard('tasks.execute'), v({ ...id, body: val.completeBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.completeTask(schoolId, grants, actorId, params.id, body, ctx)));
r.post('/:id/verify', ...guard('tasks.verify'), v({ ...id, body: val.verifyBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.verifyTask(schoolId, grants, actorId, params.id, body, ctx)));
r.post('/:id/cancel', ...guard('tasks.assign'), v({ ...id, body: val.cancelBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.cancelTask(schoolId, grants, actorId, params.id, body, ctx)));
r.post('/:id/evidence', ...guard('tasks.execute'), upload.single('file'), v(id), asyncHandler(async (req, res) => {
  const { data } = await s.uploadEvidence(req.schoolId, req.matchedGrants, req.auth.userId, req.params.id, req.file, auditContext(req));
  return ok(res, data, { status: 201 });
}));
r.post('/:id/evidence/:docId/download-link', ...guard('tasks.read', 'tasks.execute'), v({ params: val.docParams }), handler(({ schoolId, grants, actorId, params, ctx }) => s.evidenceLink(schoolId, grants, actorId, params.id, params.docId, ctx)));
export default r;
