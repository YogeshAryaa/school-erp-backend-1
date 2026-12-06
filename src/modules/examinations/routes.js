import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler, pdfHandler } from '../../shared/http.js';
import * as print from '../printables/service.js';
import * as s from './service.js';
import * as val from './validation.js';

const hasMarksEnter = (grants) => grants.some((g) => g.code === 'marks.enter');
const id = { params: val.idParams };

export const examsRouter = Router();
const e = examsRouter;
e.get('/', ...guard('exams.read'), v({ query: val.listQuery }), handler(({ schoolId, query }) => s.listExams(schoolId, query)));
e.post('/', ...guard('exams.manage'), v({ body: val.createBody }), handler(({ schoolId, actorId, body, ctx }) => s.createExam(schoolId, actorId, body, ctx), { status: 201 }));
e.get('/:id', ...guard('exams.read'), v(id), handler(({ schoolId, params }) => s.getExam(schoolId, params.id)));
e.patch('/:id', ...guard('exams.manage'), v({ ...id, body: val.updateBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateExam(schoolId, actorId, params.id, body, ctx)));
e.put('/:id/schedule', ...guard('exams.manage'), v({ ...id, body: val.scheduleBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.setSchedule(schoolId, actorId, params.id, body, ctx)));
e.put('/:id/remarks', ...guard('marks.enter', 'results.publish'), v({ ...id, body: val.remarkBody }), handler(({ schoolId, grants, access, actorId, params, body, ctx }) => s.setRemark(schoolId, grants, actorId, access, params.id, body, ctx)));
e.post('/:id/publish-results', ...guard('results.publish'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.publishResults(schoolId, actorId, params.id, ctx)));

export const examSubjectsRouter = Router();
const x = examSubjectsRouter;
x.get('/', ...guard('exams.read', 'marks.enter', 'marks.review'), v({ query: val.subjectListQuery }), handler(({ schoolId, grants, query }) => s.listExamSubjects(schoolId, grants, query)));
x.get('/:id/marks', ...guard('marks.enter', 'marks.review'), v(id), handler(({ schoolId, grants, params }) => s.getMarks(schoolId, grants, params.id, { assignmentRequired: hasMarksEnter(grants) && !grants.some((g) => g.code === 'marks.review') && !grants.some((g) => g.scope?.type === 'school') })));
x.put('/:id/marks', ...guard('marks.enter'), v({ ...id, body: val.marksBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.enterMarks(schoolId, grants, actorId, params.id, body, ctx)));
x.post('/:id/submit-marks', ...guard('marks.enter'), v(id), handler(({ schoolId, grants, actorId, params, ctx }) => s.submitMarks(schoolId, grants, actorId, params.id, ctx)));
x.post('/:id/review', ...guard('marks.review'), v({ ...id, body: val.reviewBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.reviewMarks(schoolId, grants, actorId, params.id, body, ctx)));

export const examResultsRouter = Router();
const r = examResultsRouter;
r.get('/', ...guard('results.read'), v({ query: val.resultListQuery }), handler(({ schoolId, grants, query }) => s.listResults(schoolId, grants, query)));
r.get('/:id/history', ...guard('results.correct'), v(id), handler(({ schoolId, grants, params }) => s.resultHistory(schoolId, grants, params.id)));
r.post('/:id/corrections', ...guard('results.correct'), v({ ...id, body: val.correctionBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.requestCorrection(schoolId, grants, actorId, params.id, body, ctx), { status: 201 }));
r.post('/:id/corrections/:correctionId/approve', ...guard('results.correct'), v({ params: val.correctionParams, body: val.decisionBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.decideCorrection(schoolId, grants, actorId, params.id, params.correctionId, 'approve', body.note, ctx)));
r.post('/:id/corrections/:correctionId/reject', ...guard('results.correct'), v({ params: val.correctionParams, body: val.decisionBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.decideCorrection(schoolId, grants, actorId, params.id, params.correctionId, 'reject', body.note, ctx)));

export const reportCardsRouter = Router();
reportCardsRouter.get('/pdf', ...guard('results.read'), v({ query: val.reportCardQuery }), pdfHandler(({ schoolId, grants, query }) => print.reportCardPdfForStaff(schoolId, grants, query)));
reportCardsRouter.get('/', ...guard('results.read'), v({ query: val.reportCardQuery }), handler(({ schoolId, grants, query }) => s.reportCard(schoolId, grants, query)));
