import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, pick, changedFields, flattenForSet } from '../../shared/database/scoped.js';
import { nextSequence, pad } from '../../shared/database/counter.js';
import { recordAudit } from '../audit/service.js';
import { createEnrollment, validateEnrollmentTarget } from '../enrollments/service.js';
import { Student } from './model.js';
import { getVisibleStudent, studentScope } from './access.js';
import { dedupeKey, isAgeSane, assertStudentCan, serializeStudent } from './rules.js';

const UPDATABLE = ['firstName', 'middleName', 'lastName', 'dateOfBirth', 'gender', 'bloodGroup', 'contact', 'address'];
const out = (s) => serializeStudent(s);

export async function nextAdmissionNumber(schoolId, date = new Date()) {
  const year = date.getUTCFullYear();
  return `ADM-${year}-${pad(await nextSequence(schoolId, `admission:${year}`))}`;
}

/** Possible duplicate identities (same name + DOB). Returns minimal fields only. */
export async function findDuplicates(schoolId, person, excludeId) {
  const found = await Student.find({ schoolId, dedupeKey: dedupeKey(person), ...(excludeId && { _id: { $ne: excludeId } }) }).select('admissionNumber status').limit(5).lean();
  return found.map((s) => ({ id: String(s._id), admissionNumber: s.admissionNumber, status: s.status }));
}
export function duplicateError(candidates) {
  const e = AppError.conflict('A student with the same name and date of birth already exists. Confirm this is a different person to continue.', 'POSSIBLE_DUPLICATE');
  e.details = candidates;
  return e;
}

export async function listStudents(schoolId, grants, query) {
  const scope = await studentScope(schoolId, grants);
  if (scope.mode === 'none') return { data: { students: [] }, meta: { page: 1, limit: 0, total: 0, totalPages: 0 } };
  const extra = scope.mode === 'filter' ? { $and: [scope.filter] } : {};
  if (query.classId) extra['current.classId'] = query.classId;
  if (query.sectionId) extra['current.sectionId'] = query.sectionId;
  if (query.academicSessionId) extra['current.academicSessionId'] = query.academicSessionId;
  const { items, meta } = await listScoped(Student, schoolId, query, { filterFields: ['status'], searchFields: ['firstName', 'lastName', 'admissionNumber'], sortFields: ['firstName', 'lastName', 'admissionNumber', 'createdAt'], defaultSort: 'firstName', extra, select: '-dedupeKey' });
  return { data: { students: items }, meta };
}

export async function getStudent(schoolId, grants, id) {
  return { data: { student: out(await getVisibleStudent(schoolId, grants, id)) } };
}

export async function createStudent(schoolId, actorId, body, ctx) {
  const { confirmNewIdentity, enrollment, ...profile } = body;
  if (!isAgeSane(profile.dateOfBirth)) throw AppError.validation([{ location: 'body', path: 'dateOfBirth', message: 'Date of birth implies an unrealistic age (2-25 years)' }]);
  if (!confirmNewIdentity) { const dups = await findDuplicates(schoolId, profile); if (dups.length) throw duplicateError(dups); }
  if (enrollment) await validateEnrollmentTarget(schoolId, enrollment); // fail before creating anything
  const student = await Student.create({ ...profile, schoolId, admissionNumber: await nextAdmissionNumber(schoolId), dedupeKey: dedupeKey(profile) });
  if (enrollment) await createEnrollment({ schoolId, actorId, student, target: enrollment });
  await recordAudit(ctx, { schoolId, actorId, action: 'students.create', resourceType: 'student', resourceId: student._id, changes: { admissionNumber: student.admissionNumber, enrolled: Boolean(enrollment) } });
  return { data: { student: out(await Student.findById(student._id)) } };
}

export async function updateStudent(schoolId, grants, actorId, id, body, ctx) {
  const student = await getVisibleStudent(schoolId, grants, id);
  if (student.status === 'archived') throw AppError.conflict('Archived students are read-only.', 'INVALID_STATE_TRANSITION');
  if (body.dateOfBirth && !isAgeSane(body.dateOfBirth)) throw AppError.validation([{ location: 'body', path: 'dateOfBirth', message: 'Date of birth implies an unrealistic age (2-25 years)' }]);
  const before = student.toObject();
  const flat = flattenForSet(pick(body, UPDATABLE));
  student.set(flat);
  student.dedupeKey = dedupeKey(student);
  await student.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'students.update', resourceType: 'student', resourceId: id, changes: Object.keys(changedFields(before, student.toObject(), UPDATABLE)) });
  return { data: { student: out(student) } };
}

export async function archiveStudent(schoolId, grants, actorId, id, ctx) {
  const student = await getVisibleStudent(schoolId, grants, id);
  assertStudentCan(student.status, 'archive');
  const from = student.status;
  student.status = 'archived';
  await student.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'students.archive', resourceType: 'student', resourceId: id, changes: { from } });
  return { data: { student: out(student) } };
}

// ----- restricted medical alert (separate endpoint, separate permission, access is audited)
export async function getMedical(schoolId, grants, actorId, id, ctx) {
  const student = await getVisibleStudent(schoolId, grants, id, '+medicalAlert');
  await recordAudit(ctx, { schoolId, actorId, action: 'students.medical_read', resourceType: 'student', resourceId: id });
  return { data: { medicalAlert: student.medicalAlert ?? null } };
}
export async function setMedical(schoolId, grants, actorId, id, body, ctx) {
  const student = await getVisibleStudent(schoolId, grants, id);
  await Student.updateOne({ _id: student._id, schoolId }, { $set: { medicalAlert: { ...body, updatedAt: new Date(), updatedBy: actorId } } });
  await recordAudit(ctx, { schoolId, actorId, action: 'students.medical_update', resourceType: 'student', resourceId: id, changes: { severity: body.severity } });
  return { data: { medicalAlert: { ...body } } };
}
export { getOr404 };
