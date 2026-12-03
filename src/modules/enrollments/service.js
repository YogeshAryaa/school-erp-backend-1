import { AppError } from '../../shared/errors/AppError.js';
import { AcademicSession } from '../academicSessions/model.js';
import { SchoolClass } from '../classes/model.js';
import { Section } from '../sections/model.js';
import { Student } from '../students/model.js';
import { Enrollment } from './model.js';

const invalid = (path, message) => AppError.validation([{ location: 'body', path, message }]);

/** Read-only validation of an enrollment target; every reference must belong to this school (rule 8). */
export async function validateEnrollmentTarget(schoolId, { academicSessionId, classId, sectionId }) {
  const session = await AcademicSession.findOne({ _id: academicSessionId, schoolId }).lean();
  if (!session) throw invalid('academicSessionId', 'Academic session does not exist in this school');
  if (!['planned', 'active'].includes(session.status)) throw AppError.conflict('This academic session no longer accepts enrollments.', 'SESSION_CLOSED');
  const cls = await SchoolClass.findOne({ _id: classId, schoolId, status: 'active' }).lean();
  if (!cls) throw invalid('classId', 'Class does not exist in this school');
  const section = await Section.findOne({ _id: sectionId, schoolId, academicSessionId, classId, status: 'active' }).lean();
  if (!section) throw invalid('sectionId', 'Section does not belong to this class and session');
  const count = await Enrollment.countDocuments({ schoolId, sectionId, status: 'active' });
  if (count >= section.capacity) throw AppError.conflict(`Section ${section.name} is full (${section.capacity}).`, 'SECTION_FULL');
  return { session, cls, section };
}

/**
 * Idempotent: re-running for a student already enrolled in the same section/session returns the existing record.
 * Capacity is checked then inserted (a concurrent burst could exceed capacity by a few seats; documented limitation).
 */
export async function createEnrollment({ schoolId, actorId, student, target, rollNumber, reason = null }) {
  const existing = await Enrollment.findOne({ schoolId, studentId: student._id, academicSessionId: target.academicSessionId, status: 'active' });
  if (existing) {
    if (String(existing.sectionId) === String(target.sectionId)) return existing;
    throw AppError.conflict('Student already has an active enrollment in this session.', 'ALREADY_ENROLLED');
  }
  await validateEnrollmentTarget(schoolId, target);
  let enrollment;
  try {
    enrollment = await Enrollment.create({ schoolId, studentId: student._id, ...target, rollNumber, reason, createdBy: actorId });
  } catch (err) {
    if (err.code === 11000) throw AppError.conflict('Student already has an active enrollment in this session.', 'ALREADY_ENROLLED');
    throw err;
  }
  await Student.updateOne({ _id: student._id, schoolId }, { $set: { current: { ...target, enrollmentId: enrollment._id } } });
  return enrollment;
}

/** Closes an enrollment without deleting it. Returns null if it was no longer active (concurrent change). */
export const closeEnrollment = (schoolId, enrollmentId, status, reason = null) =>
  Enrollment.findOneAndUpdate({ _id: enrollmentId, schoolId, status: 'active' }, { $set: { status, endDate: new Date(), reason } }, { new: true });
