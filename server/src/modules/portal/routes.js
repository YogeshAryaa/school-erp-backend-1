import { Router } from 'express';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { ok } from '../../shared/utils/response.js';
import { auditContext } from '../../middleware/requestContext.js';
import { authenticate } from '../../middleware/authenticate.js';
import { resolveSchoolScope } from '../../middleware/resolveSchoolScope.js';
import { requirePermission } from '../../middleware/authorize.js';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import { requireIdempotencyKey } from '../../shared/database/idempotency.js';
import { AppError } from '../../shared/errors/AppError.js';
import { upload } from '../documents/routes.js';
import { Payment } from '../payments/model.js';
import { createCheckout, getPayment, receipt } from '../payments/service.js';
import { checkoutBody } from '../payments/validation.js';
import { buildFeeAccount } from '../fees/account.js';
import * as hw from '../homework/service.js';
import { parentLinks, requireChild, requireSelf, portalGrants, studentMayViewFees } from './access.js';
import * as svc from './service.js';
import * as print from '../printables/service.js';
import * as media from '../media/service.js';
import { sendImage } from '../media/routes.js';
import * as accounts from './accounts.service.js';
import * as ptm from '../meetings/service.js';
import * as ptmVal from '../meetings/validation.js';
import * as val from './validation.js';

/** Same as h, for a PDF download: fn(req) returns { buffer, filename }. */
const hpdf = (fn) => asyncHandler(async (req, res) => { const { buffer, filename } = await fn(req); res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); return res.send(buffer); });
/** Wraps a portal handler: it receives (req) and returns { data, meta }. */
const h = (fn, { status = 200 } = {}) => asyncHandler(async (req, res) => { const { data, meta } = await fn(req); return ok(res, data, { status, meta }); });
const ctxOf = auditContext;

// ============================================================== parent portal  (/portal/parent)
const base = [authenticate, resolveSchoolScope, requirePermission('portal.parent.access')];
export const parentRouter = Router();
const p = parentRouter;
p.get('/children', ...base, h(async (req) => ({ data: { children: await svc.childCards(req.schoolId, await parentLinks(req.schoolId, req.auth.userId)) } })));
p.get('/children/:id', ...base, v({ params: val.childParams }), requireChild('profile'), h((req) => svc.profile(req.schoolId, req.child.student)));
p.get('/children/:id/attendance', ...base, v({ params: val.childParams, query: val.attendanceQuery }), requireChild('attendance'), h((req) => svc.attendance(req.schoolId, req.child.student, req.query)));
p.get('/children/:id/results', ...base, v({ params: val.childParams }), requireChild('results'), h((req) => svc.results(req.schoolId, req.child.student)));
p.get('/children/:id/photo', ...base, v({ params: val.childParams }), requireChild('profile'), asyncHandler(async (req, res) => sendImage(res, req, await media.getStudentPhotoForPortal(req.schoolId, req.child.student._id))));
p.get('/children/:id/report-cards/:examId/pdf', ...base, v({ params: val.childExam }), requireChild('results'), hpdf((req) => print.reportCardPdfForPortal(req.schoolId, req.child.student, req.params.examId)));
p.get('/children/:id/report-cards/:examId', ...base, v({ params: val.childExam }), requireChild('results'), h((req) => svc.reportCard(req.schoolId, req.child.student, req.params.examId)));
p.get('/children/:id/timetable', ...base, v({ params: val.childParams }), requireChild('timetable'), h((req) => svc.timetable(req.schoolId, req.child.student)));
p.get('/children/:id/transport', ...base, v({ params: val.childParams }), requireChild('transport'), h((req) => svc.transport(req.schoolId, req.child.student)));
p.get('/children/:id/library', ...base, v({ params: val.childParams }), requireChild('library'), h((req) => svc.library(req.schoolId, req.child.student)));
p.get('/children/:id/certificates/:certId/pdf', ...base, v({ params: val.childCert }), requireChild('certificates'), hpdf((req) => print.certificatePdfForPortal(req.schoolId, req.child.student, req.params.certId)));
p.get('/children/:id/certificates', ...base, v({ params: val.childParams }), requireChild('certificates'), h((req) => svc.certificates(req.schoolId, req.child.student)));
p.post('/children/:id/certificates', ...base, v({ params: val.childParams, body: val.portalCertRequest }), requireChild('certificates'), h((req) => svc.requestCert(req.schoolId, req.child.student, req.auth.userId, req.body, ctxOf(req)), { status: 201 }));
p.get('/children/:id/pickup-authorizations', ...base, v({ params: val.childParams }), requireChild('pickup'), h((req) => svc.pickups(req.schoolId, req.child.student)));
p.get('/children/:id/homework', ...base, v({ params: val.childParams }), requireChild('homework'), h((req) => hw.studentHomework(req.schoolId, req.child.student)));
p.get('/children/:id/homework/:homeworkId/resources', ...base, v({ params: val.childHomework }), requireChild('homework'), h((req) => hw.studentResources(req.schoolId, req.child.student, req.params.homeworkId)));
p.post('/children/:id/homework/:homeworkId/resources/:docId/download-link', ...base, v({ params: val.childHomeworkDoc }), requireChild('homework'), h((req) => hw.studentResourceLink(req.schoolId, req.child.student, req.params.homeworkId, req.params.docId, req.auth.userId, ctxOf(req))));
// parent-teacher meetings: the student always comes from the verified guardian link; only teachers of that child can be booked
p.get('/children/:id/meetings/events', ...base, v({ params: val.childParams }), requireChild('profile'), h((req) => ptm.portalEvents(req.schoolId, req.child.student)));
p.get('/children/:id/meetings/events/:eventId', ...base, v({ params: ptmVal.portalEventParams }), requireChild('profile'), h((req) => ptm.portalTeachers(req.schoolId, req.child.student, req.params.eventId)));
p.post('/children/:id/meetings/events/:eventId/bookings', ...base, v({ params: ptmVal.portalEventParams, body: ptmVal.portalBookBody }), requireChild('profile'), h((req) => ptm.portalBook(req.schoolId, req.auth.userId, req.child.student, req.params.eventId, req.body, ctxOf(req)), { status: 201 }));
p.get('/children/:id/meetings/bookings', ...base, v({ params: val.childParams }), requireChild('profile'), h((req) => ptm.portalBookings(req.schoolId, req.child.student)));
p.post('/children/:id/meetings/bookings/:bookingId/cancel', ...base, v({ params: ptmVal.portalBookingParams, body: ptmVal.portalCancelBody }), requireChild('profile'), h((req) => ptm.portalCancel(req.schoolId, req.auth.userId, req.child.student, req.params.bookingId, req.body, ctxOf(req))));
// fees: only for guardians whose verified link allows viewing fees; the amount is always computed on the server
p.get('/children/:id/fee-account', ...base, v({ params: val.childParams }), requireChild('fees'), h((req) => buildFeeAccount(req.schoolId, req.child.student)));
p.post('/children/:id/payments/checkout', ...base, v({ params: val.childParams, body: checkoutBody.omit({ studentId: true }).strict() }), requireChild('fees'),
  h((req) => createCheckout(req.schoolId, portalGrants(req, 'payments.checkout'), req.auth.userId, { studentId: req.params.id, items: req.body.items }, requireIdempotencyKey(req.headers), ctxOf(req)), { status: 201 }));
const ownPayment = asyncHandler(async (req, res, next) => { // a payment is reachable only through the child it belongs to
  if (!(await Payment.exists({ _id: req.params.paymentId, schoolId: req.schoolId, studentId: req.params.id }))) throw AppError.notFound('Payment not found.');
  next();
});
p.get('/children/:id/payments/:paymentId', ...base, v({ params: val.childPayment }), requireChild('fees'), ownPayment, h((req) => getPayment(req.schoolId, portalGrants(req, 'payments.read'), req.params.paymentId)));
p.get('/children/:id/payments/:paymentId/receipt', ...base, v({ params: val.childPayment }), requireChild('fees'), ownPayment, h((req) => receipt(req.schoolId, portalGrants(req, 'payments.read'), req.params.paymentId)));

// ============================================================== student portal  (/portal/student)
const sbase = [authenticate, resolveSchoolScope, requirePermission('portal.student.access'), requireSelf];
export const studentRouter = Router();
const s = studentRouter;
s.get('/profile', ...sbase, h((req) => svc.profile(req.schoolId, req.student)));
s.get('/attendance', ...sbase, v({ query: val.attendanceQuery }), h((req) => svc.attendance(req.schoolId, req.student, req.query)));
s.get('/results', ...sbase, h((req) => svc.results(req.schoolId, req.student)));
s.get('/photo', ...sbase, asyncHandler(async (req, res) => sendImage(res, req, await media.getStudentPhotoForPortal(req.schoolId, req.student._id))));
s.get('/report-cards/:examId/pdf', ...sbase, v({ params: val.examParams }), hpdf((req) => print.reportCardPdfForPortal(req.schoolId, req.student, req.params.examId)));
s.get('/report-cards/:examId', ...sbase, v({ params: val.examParams }), h((req) => svc.reportCard(req.schoolId, req.student, req.params.examId)));
s.get('/timetable', ...sbase, h((req) => svc.timetable(req.schoolId, req.student)));
s.get('/transport', ...sbase, h((req) => svc.transport(req.schoolId, req.student)));
s.get('/library', ...sbase, h((req) => svc.library(req.schoolId, req.student)));
s.get('/homework', ...sbase, h((req) => hw.studentHomework(req.schoolId, req.student)));
s.get('/homework/:homeworkId/resources', ...sbase, v({ params: val.hwParams }), h((req) => hw.studentResources(req.schoolId, req.student, req.params.homeworkId)));
s.post('/homework/:homeworkId/resources/:docId/download-link', ...sbase, v({ params: val.hwDocParams }), h((req) => hw.studentResourceLink(req.schoolId, req.student, req.params.homeworkId, req.params.docId, req.auth.userId, ctxOf(req))));
s.post('/homework/:homeworkId/submissions', ...sbase, v({ params: val.hwParams, body: val.hwSubmissionBody }), h((req) => hw.submitHomework(req.schoolId, req.student, req.params.homeworkId, req.body, ctxOf(req)), { status: 201 }));
s.post('/homework/:homeworkId/submission/documents', ...sbase, upload.single('file'), v({ params: val.hwParams, body: val.fileCategory }), asyncHandler(async (req, res) => {
  const { data } = await hw.uploadSubmissionFile(req.schoolId, req.student, req.params.homeworkId, req.file, ctxOf(req));
  return ok(res, data, { status: 201 });
}));
s.get('/fees', ...sbase, h(async (req) => { // only when the school allows students to see fees
  if (!(await studentMayViewFees(req.schoolId))) throw AppError.forbidden('Fee information is not available to students at this school.');
  return buildFeeAccount(req.schoolId, req.student);
}));

// ============================================================== staff: portal accounts
export const accountsRouter = Router();
accountsRouter.post('/', ...guard('portal.accounts.manage'), v({ body: val.provisionBody }), handler(({ schoolId, actorId, body, ctx }) => accounts.provision(schoolId, actorId, body, ctx), { status: 201 }));
accountsRouter.post('/revoke', ...guard('portal.accounts.manage'), v({ body: val.revokeBody }), handler(({ schoolId, actorId, body, ctx }) => accounts.revoke(schoolId, actorId, body, ctx)));

