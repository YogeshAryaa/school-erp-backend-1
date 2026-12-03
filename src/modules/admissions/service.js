import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, assertSameSchoolRef, pick } from '../../shared/database/scoped.js';
import { nextSequence, pad } from '../../shared/database/counter.js';
import { recordAudit } from '../audit/service.js';
import { AcademicSession } from '../academicSessions/model.js';
import { SchoolClass } from '../classes/model.js';
import { SchoolSettings } from '../schools/settings.model.js';
import { Document } from '../documents/model.js';
import { Student } from '../students/model.js';
import { Guardian, StudentGuardian } from '../guardians/model.js';
import { dedupeKey, isAgeSane } from '../students/rules.js';
import { duplicateError, findDuplicates, nextAdmissionNumber } from '../students/service.js';
import { createEnrollment, validateEnrollmentTarget } from '../enrollments/service.js';
import { AdmissionApplication } from './model.js';
import { EDITABLE_STATUSES, assertTransition, checklistStatus, missingMandatory, readyForAcceptance } from './rules.js';

const invalid = (path, message) => AppError.validation([{ location: 'body', path, message }]);

async function checklistFor(schoolId, app) {
  const settings = await SchoolSettings.findOne({ schoolId }).lean();
  const docs = await Document.find({ schoolId, ownerType: 'admission', ownerId: app._id }).select('category status').lean();
  return checklistStatus(settings?.documents?.admissionRequired ?? [], docs);
}

export async function listApplications(schoolId, query) {
  const { items, meta } = await listScoped(AdmissionApplication, schoolId, query, {
    filterFields: ['status', 'academicSessionId', 'requestedClassId'], searchFields: ['applicationNumber', 'applicant.firstName', 'applicant.lastName'],
    sortFields: ['createdAt', 'applicationNumber', 'status'], defaultSort: '-createdAt' });
  return { data: { applications: items }, meta };
}

export async function getApplication(schoolId, id) {
  const app = await getOr404(AdmissionApplication, schoolId, id, 'Application');
  return { data: { application: app.toObject(), checklist: await checklistFor(schoolId, app) } };
}

async function validateRefs(schoolId, { academicSessionId, requestedClassId }) {
  const session = await AcademicSession.findOne({ _id: academicSessionId, schoolId }).lean();
  if (!session) throw invalid('academicSessionId', 'Academic session does not exist in this school');
  if (!['planned', 'active'].includes(session.status)) throw AppError.conflict('This academic session no longer accepts applications.', 'SESSION_CLOSED');
  await assertSameSchoolRef(SchoolClass, schoolId, requestedClassId, 'requestedClassId', { status: 'active' });
  return session;
}

function normaliseGuardians(guardians) {
  const primaries = guardians.filter((g) => g.isPrimary).length;
  if (primaries > 1) throw invalid('guardians', 'Only one guardian can be primary');
  return guardians.map((g, i) => ({ ...g, isPrimary: primaries === 0 ? i === 0 : g.isPrimary }));
}

export async function createApplication(schoolId, actorId, body, ctx) {
  const session = await validateRefs(schoolId, body);
  if (!isAgeSane(body.applicant.dateOfBirth)) throw invalid('applicant.dateOfBirth', 'Date of birth implies an unrealistic age (2-25 years)');
  const number = `APP-${session.startDate.getUTCFullYear()}-${pad(await nextSequence(schoolId, `application:${session._id}`))}`;
  const app = await AdmissionApplication.create({ ...body, guardians: normaliseGuardians(body.guardians), schoolId, applicationNumber: number, createdBy: actorId,
    history: [{ from: null, to: 'submitted', at: new Date(), by: actorId }] });
  await recordAudit(ctx, { schoolId, actorId, action: 'admissions.create', resourceType: 'admission', resourceId: app._id, changes: { applicationNumber: number } });
  return { data: { application: app.toObject() } };
}

export async function updateApplication(schoolId, actorId, id, body, ctx) {
  const app = await getOr404(AdmissionApplication, schoolId, id, 'Application');
  if (!EDITABLE_STATUSES.includes(app.status)) throw AppError.conflict(`A ${app.status} application can no longer be edited.`, 'INVALID_STATE_TRANSITION');
  if (body.requestedClassId) await assertSameSchoolRef(SchoolClass, schoolId, body.requestedClassId, 'requestedClassId', { status: 'active' });
  if (body.applicant?.dateOfBirth && !isAgeSane(body.applicant.dateOfBirth)) throw invalid('applicant.dateOfBirth', 'Date of birth implies an unrealistic age (2-25 years)');
  const patch = pick(body, ['requestedClassId', 'previousSchool']);
  if (body.applicant) patch.applicant = { ...app.applicant.toObject(), ...body.applicant };
  if (body.guardians) patch.guardians = normaliseGuardians(body.guardians);
  app.set(patch);
  await app.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'admissions.update', resourceType: 'admission', resourceId: id, changes: { fields: Object.keys(patch) } });
  return { data: { application: app.toObject() } };
}

async function move(schoolId, actorId, id, to, ctx, { reason, set = {} } = {}) {
  const app = await getOr404(AdmissionApplication, schoolId, id, 'Application');
  assertTransition(app.status, to);
  // Atomic on previous status: two reviewers acting at once cannot both succeed.
  const updated = await AdmissionApplication.findOneAndUpdate({ _id: id, schoolId, status: app.status },
    { $set: { status: to, ...(reason && { decisionReason: reason }), ...set }, $push: { history: { from: app.status, to, at: new Date(), by: actorId, reason } } }, { new: true });
  if (!updated) throw AppError.conflict('Application changed concurrently. Reload and retry.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: `admissions.${to}`, resourceType: 'admission', resourceId: id, reason, changes: { from: app.status, to } });
  return { app: updated };
}

export async function startReview(schoolId, actorId, id, ctx) {
  const { app } = await move(schoolId, actorId, id, 'under_review', ctx);
  return { data: { application: app.toObject() } };
}
export async function requestDocuments(schoolId, actorId, id, body, ctx) {
  const { app } = await move(schoolId, actorId, id, 'documents_requested', ctx, { reason: body.message, set: { requestedDocuments: { codes: body.codes, message: body.message, requestedAt: new Date() } } });
  return { data: { application: app.toObject() } };
}
export async function accept(schoolId, actorId, id, ctx) {
  const app = await getOr404(AdmissionApplication, schoolId, id, 'Application');
  const checklist = await checklistFor(schoolId, app);
  if (!readyForAcceptance(checklist)) {
    const e = AppError.conflict('All mandatory documents must be verified before acceptance.', 'DOCUMENTS_INCOMPLETE');
    e.details = missingMandatory(checklist).map((code) => ({ path: code, message: 'not verified' }));
    throw e;
  }
  const r = await move(schoolId, actorId, id, 'accepted', ctx);
  return { data: { application: r.app.toObject() } };
}
export async function reject(schoolId, actorId, id, body, ctx) {
  return { data: { application: (await move(schoolId, actorId, id, 'rejected', ctx, { reason: body.reason })).app.toObject() } };
}
export async function withdraw(schoolId, actorId, id, body, ctx) {
  return { data: { application: (await move(schoolId, actorId, id, 'withdrawn', ctx, { reason: body.reason })).app.toObject() } };
}

/**
 * Accepted application -> student + guardians + enrollment. Retry-safe without transactions:
 *  1) read-only validation, 2) atomic claim accepted->enrolling, 3) each write is idempotent
 *  (student by unique sourceApplicationId, guardians by phone, links by unique active pair, enrollment by unique active key),
 *  4) finalise. A crash at any point is resumed by calling enroll again; a duplicate student identity is impossible.
 */
export async function enroll(schoolId, actorId, id, body, ctx) {
  let app = await getOr404(AdmissionApplication, schoolId, id, 'Application');
  if (app.status === 'enrolled') return { data: { application: app.toObject(), studentId: String(app.enrolledStudentId), alreadyEnrolled: true } };
  if (!['accepted', 'enrolling'].includes(app.status)) throw AppError.conflict(`A ${app.status} application cannot be enrolled.`, 'INVALID_STATE_TRANSITION');

  const target = { academicSessionId: app.academicSessionId, classId: app.requestedClassId, sectionId: body.sectionId };
  let student = await Student.findOne({ schoolId, sourceApplicationId: app._id });
  if (!student) {
    await validateEnrollmentTarget(schoolId, target);
    if (!body.confirmNewIdentity) { const dups = await findDuplicates(schoolId, app.applicant); if (dups.length) throw duplicateError(dups); }
  }
  if (app.status === 'accepted') {
    const claimed = await AdmissionApplication.findOneAndUpdate({ _id: id, schoolId, status: 'accepted' }, { $set: { status: 'enrolling' }, $push: { history: { from: 'accepted', to: 'enrolling', at: new Date(), by: actorId } } }, { new: true });
    if (!claimed) throw AppError.conflict('Application is already being enrolled.', 'VERSION_CONFLICT');
    app = claimed;
  }
  if (!student) {
    try {
      student = await Student.create({ schoolId, admissionNumber: await nextAdmissionNumber(schoolId), ...app.applicant.toObject(), sourceApplicationId: app._id, dedupeKey: dedupeKey(app.applicant) });
    } catch (err) {
      if (err.code !== 11000) throw err;
      student = await Student.findOne({ schoolId, sourceApplicationId: app._id }); // concurrent retry won the race
    }
  }
  for (const g of app.guardians) {
    const guardian = (await Guardian.findOne({ schoolId, phone: g.phone, status: 'active' })) ?? (await Guardian.create({ schoolId, firstName: g.firstName, lastName: g.lastName, phone: g.phone, email: g.email }));
    await StudentGuardian.updateOne({ schoolId, studentId: student._id, guardianId: guardian._id, active: true },
      { $setOnInsert: { relationship: g.relationship, isPrimary: g.isPrimary, validFrom: new Date() } }, { upsert: true });
  }
  const enrollment = await createEnrollment({ schoolId, actorId, student, target, rollNumber: body.rollNumber });
  const done = await AdmissionApplication.findOneAndUpdate({ _id: id, schoolId, status: 'enrolling' }, { $set: { status: 'enrolled', enrolledStudentId: student._id }, $push: { history: { from: 'enrolling', to: 'enrolled', at: new Date(), by: actorId } } }, { new: true });
  await recordAudit(ctx, { schoolId, actorId, action: 'admissions.enroll', resourceType: 'admission', resourceId: id, changes: { studentId: String(student._id), admissionNumber: student.admissionNumber, enrollmentId: String(enrollment._id) } });
  return { data: { application: (done ?? app).toObject(), studentId: String(student._id), admissionNumber: student.admissionNumber, enrollmentId: String(enrollment._id) } };
}
