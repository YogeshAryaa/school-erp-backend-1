import { Router } from 'express';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { ok } from '../../shared/utils/response.js';
import { auditContext } from '../../middleware/requestContext.js';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import { upload } from '../documents/routes.js';
import * as s from './service.js';
import * as val from './validation.js';

const r = Router();
const id = { params: val.idParams };
r.get('/', ...guard('homework.read'), v({ query: val.listQuery }), handler(({ schoolId, grants, query }) => s.listHomework(schoolId, grants, query)));
r.post('/', ...guard('homework.create'), v({ body: val.createBody }), handler(({ schoolId, grants, actorId, body, ctx }) => s.createHomework(schoolId, grants, actorId, body, ctx), { status: 201 }));
r.get('/:id', ...guard('homework.read'), v(id), handler(({ schoolId, grants, params }) => s.getHomework(schoolId, grants, params.id)));
r.patch('/:id', ...guard('homework.update'), v({ ...id, body: val.updateBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.updateHomework(schoolId, grants, actorId, params.id, body, ctx)));
r.post('/:id/publish', ...guard('homework.publish'), v(id), handler(({ schoolId, grants, actorId, params, ctx }) => s.publishHomework(schoolId, grants, actorId, params.id, ctx)));
r.post('/:id/close', ...guard('homework.update'), v(id), handler(({ schoolId, grants, actorId, params, ctx }) => s.closeHomework(schoolId, grants, actorId, params.id, ctx)));
r.post('/:id/archive', ...guard('homework.update'), v(id), handler(({ schoolId, grants, actorId, params, ctx }) => s.archiveHomework(schoolId, grants, actorId, params.id, ctx)));
r.get('/:id/submissions', ...guard('homework.read'), v(id), handler(({ schoolId, grants, params }) => s.listSubmissions(schoolId, grants, params.id)));
r.post('/:id/submissions/:submissionId/feedback', ...guard('homework.update'), v({ params: val.feedbackParams, body: val.feedbackBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.giveFeedback(schoolId, grants, actorId, params.id, params.submissionId, body, ctx)));
r.post('/:id/documents', ...guard('homework.update'), upload.single('file'), v({ ...id, body: val.docCategory }), asyncHandler(async (req, res) => {
  const { data } = await s.uploadResource(req.schoolId, req.matchedGrants, req.auth.userId, req.params.id, { category: req.body.category, file: req.file }, auditContext(req));
  return ok(res, data, { status: 201 });
}));
r.post('/:id/documents/:docId/download-link', ...guard('homework.read'), v({ params: val.feedbackParams.omit({ submissionId: true }).extend({ docId: val.idParams.shape.id }).strict() }), handler(({ schoolId, grants, actorId, params, ctx }) => s.resourceLink(schoolId, grants, actorId, params.id, params.docId, ctx)));
export default r;
