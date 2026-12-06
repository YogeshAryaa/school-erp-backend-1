import { AppError } from '../../shared/errors/AppError.js';
import { recordAudit } from '../audit/service.js';
import { AcademicSession } from '../academicSessions/model.js';
import { SchoolClass } from '../classes/model.js';
import { Enrollment } from '../enrollments/model.js';
import { closeEnrollment, createEnrollment, validateEnrollmentTarget } from '../enrollments/service.js';
import { Student } from './model.js';
import { getVisibleStudent } from './access.js';
import { assertStudentCan, validatePromotion, serializeStudent } from './rules.js';

const out = (s) => serializeStudent(s);

export async function listEnrollments(schoolId, grants, id) {
  const student = await getVisibleStudent(schoolId, grants, id);
  const items = await Enrollment.find({ schoolId, studentId: student._id }).sort({ startDate: -1 }).lean();
  return { data: { enrollments: items } };
}

export async function enroll(schoolId, grants, actorId, id, body, ctx) {
  const student = await getVisibleStudent(schoolId, grants, id);
  assertStudentCan(student.status, 'enroll');
  const { rollNumber, ...target } = body;
  const enrollment = await createEnrollment({ schoolId, actorId, student, target, rollNumber });
  await recordAudit(ctx, { schoolId, actorId, action: 'students.enroll', resourceType: 'student', resourceId: id, changes: { enrollmentId: String(enrollment._id), sectionId: String(enrollment.sectionId) } });
  return { data: { enrollment: enrollment.toObject() } };
}

async function currentActive(schoolId, student) {
  const enr = student.current?.enrollmentId && await Enrollment.findOne({ _id: student.current.enrollmentId, schoolId, status: 'active' });
  if (!enr) throw AppError.conflict('Student has no active enrollment.', 'NO_ACTIVE_ENROLLMENT');
  return enr;
}

/** Closes the old enrollment, opens the new one; if opening fails the old one is restored (no transactions needed, no lost history). */
async function moveEnrollment({ schoolId, actorId, student, old, closeAs, target, rollNumber, reason }) {
  const closed = await closeEnrollment(schoolId, old._id, closeAs, reason);
  if (!closed) throw AppError.conflict('Enrollment changed concurrently. Reload and retry.', 'VERSION_CONFLICT');
  try {
    return await createEnrollment({ schoolId, actorId, student: { _id: student._id }, target, rollNumber, reason });
  } catch (err) {
    await Enrollment.updateOne({ _id: old._id, schoolId }, { $set: { status: 'active', endDate: null, reason: null } });
    await Student.updateOne({ _id: student._id, schoolId }, { $set: { 'current.enrollmentId': old._id } });
    throw err;
  }
}

export async function promote(schoolId, grants, actorId, id, body, ctx) {
  const student = await getVisibleStudent(schoolId, grants, id);
  assertStudentCan(student.status, 'promote');
  const old = await currentActive(schoolId, student);
  const oldClass = await SchoolClass.findOne({ _id: old.classId, schoolId }).lean();
  if (body.outcome === 'graduated') {
    validatePromotion({ currentGrade: oldClass.gradeLevel, outcome: 'graduated' });
    await closeEnrollment(schoolId, old._id, 'completed', 'graduated');
    student.status = 'graduated';
    student.set('current.enrollmentId', undefined);
    await student.save();
  } else {
    const { toAcademicSessionId, toClassId, toSectionId, rollNumber, outcome } = body;
    const toSession = await AcademicSession.findOne({ _id: toAcademicSessionId, schoolId }).lean();
    const fromSession = await AcademicSession.findOne({ _id: old.academicSessionId, schoolId }).lean();
    if (!toSession) throw AppError.validation([{ location: 'body', path: 'toAcademicSessionId', message: 'Academic session does not exist in this school' }]);
    if (String(toSession._id) === String(fromSession._id) || toSession.startDate <= fromSession.startDate) throw AppError.validation([{ location: 'body', path: 'toAcademicSessionId', message: 'Target session must start after the current one' }]);
    const target = { academicSessionId: toAcademicSessionId, classId: toClassId, sectionId: toSectionId };
    const toClass = await SchoolClass.findOne({ _id: toClassId, schoolId }).lean();
    validatePromotion({ currentGrade: oldClass.gradeLevel, targetGrade: toClass?.gradeLevel, outcome });
    await validateEnrollmentTarget(schoolId, target); // fail before touching history
    await moveEnrollment({ schoolId, actorId, student, old, closeAs: outcome, target, rollNumber, reason: outcome });
  }
  await recordAudit(ctx, { schoolId, actorId, action: 'students.promote', resourceType: 'student', resourceId: id, changes: { outcome: body.outcome, fromEnrollment: String(old._id) } });
  return { data: { student: out(await Student.findOne({ _id: id, schoolId })) } };
}

export async function transfer(schoolId, grants, actorId, id, body, ctx) {
  const student = await getVisibleStudent(schoolId, grants, id);
  if (body.type === 'section_change') {
    assertStudentCan(student.status, 'section_change');
    const old = await currentActive(schoolId, student);
    if (String(old.sectionId) === body.toSectionId) throw AppError.conflict('Student is already in that section.', 'NO_CHANGE');
    const target = { academicSessionId: old.academicSessionId, classId: old.classId, sectionId: body.toSectionId }; // same class + session only
    await validateEnrollmentTarget(schoolId, target);
    await moveEnrollment({ schoolId, actorId, student, old, closeAs: 'section_changed', target, rollNumber: body.rollNumber, reason: body.reason });
  } else {
    assertStudentCan(student.status, 'school_exit');
    const old = await currentActive(schoolId, student);
    await closeEnrollment(schoolId, old._id, 'transferred', body.reason);
    student.status = 'transferred';
    student.exit = { date: body.dateOfLeaving, reason: body.reason, tcNumber: body.tcNumber, destinationSchool: body.destinationSchool };
    await student.save();
  }
  await recordAudit(ctx, { schoolId, actorId, action: 'students.transfer', resourceType: 'student', resourceId: id, changes: { type: body.type } });
  return { data: { student: out(await Student.findOne({ _id: id, schoolId })) } };
}

export async function withdraw(schoolId, grants, actorId, id, body, ctx) {
  const student = await getVisibleStudent(schoolId, grants, id);
  assertStudentCan(student.status, 'withdraw');
  const active = student.current?.enrollmentId;
  if (active) await closeEnrollment(schoolId, active, 'withdrawn', body.reason);
  student.status = 'withdrawn';
  student.exit = { date: body.effectiveDate, reason: body.reason };
  await student.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'students.withdraw', resourceType: 'student', resourceId: id, reason: body.reason });
  return { data: { student: out(student) } };
}
