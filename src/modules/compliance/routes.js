import { Router } from 'express';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { auditContext } from '../../middleware/requestContext.js';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

const id = { params: val.idParams };
export const complianceRouter = Router();
const r = complianceRouter;
const read = ['compliance.records.read', 'compliance.records.update', 'compliance.records.validate'];

r.get('/dashboard', ...guard(...read, 'compliance.submissions.read'), handler(({ schoolId }) => s.dashboard(schoolId)));
r.get('/students', ...guard(...read), v({ query: val.recordList }), handler(({ schoolId, query }) => s.listRecords(schoolId, query)));
r.get('/students/:id', ...guard(...read), v(id), handler(({ schoolId, params }) => s.getRecord(schoolId, params.id)));
r.patch('/students/:id', ...guard('compliance.records.update'), v({ ...id, body: val.recordPatch }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateRecord(schoolId, actorId, params.id, body, ctx)));
r.get('/students/:id/consents', ...guard('compliance.consents.read'), v(id), handler(({ schoolId, params }) => s.listConsents(schoolId, params.id)));
r.post('/students/:id/consents', ...guard('compliance.consents.record'), v({ ...id, body: val.consentBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.recordConsent(schoolId, actorId, params.id, body, ctx), { status: 201 }));

r.get('/validation', ...guard('compliance.records.validate'), v({ query: val.validationQuery }), handler(({ schoolId, query }) => s.validateSchool(schoolId, query)));
r.get('/export', ...guard('compliance.exports.create'), v({ query: val.exportQuery }), asyncHandler(async (req, res) => {
  const { buffer, filename, type } = await s.exportData(req.schoolId, req.auth.userId, req.query, auditContext(req));
  res.set({ 'Content-Type': type, 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  return res.send(buffer);
}));
r.post('/ids/validate', ...guard('compliance.records.update'), v({ body: val.idImportBody }), handler(({ schoolId, body }) => s.validateIdImport(schoolId, body)));
r.post('/ids/commit', ...guard('compliance.records.update'), v({ body: val.idImportBody }), handler(({ schoolId, actorId, body, ctx }) => s.commitIdImport(schoolId, actorId, body, ctx)));

r.get('/submissions', ...guard('compliance.submissions.read', 'compliance.submissions.manage'), v({ query: val.submissionList }), handler(({ schoolId, query }) => s.listSubmissions(schoolId, query)));
r.post('/submissions', ...guard('compliance.submissions.manage'), v({ body: val.submissionBody }), handler(({ schoolId, actorId, body, ctx }) => s.createSubmission(schoolId, actorId, body, ctx), { status: 201 }));
r.get('/submissions/:id', ...guard('compliance.submissions.read', 'compliance.submissions.manage'), v(id), handler(({ schoolId, params }) => s.getSubmission(schoolId, params.id)));
r.post('/submissions/:id/validate', ...guard('compliance.records.validate', 'compliance.submissions.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.validateSubmission(schoolId, actorId, params.id, ctx)));
r.post('/submissions/:id/submit', ...guard('compliance.submissions.manage'), v({ ...id, body: val.submitBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.markSubmitted(schoolId, actorId, params.id, body, ctx)));
r.post('/submissions/:id/outcome', ...guard('compliance.submissions.manage'), v({ ...id, body: val.outcomeBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.recordOutcome(schoolId, actorId, params.id, body, ctx)));
r.post('/submissions/:id/reopen', ...guard('compliance.submissions.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.reopenSubmission(schoolId, actorId, params.id, ctx)));
