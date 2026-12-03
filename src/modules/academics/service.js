import { AppError } from '../../shared/errors/AppError.js';
import { listScoped, assertSameSchoolRef } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { requireOpenSession } from '../academicSessions/service.js';
import { Section } from '../sections/model.js';
import { Subject } from '../subjects/model.js';
import { Staff } from '../staff/model.js';
import { JobRole } from '../jobRoles/model.js';
import { SubjectAssignment, ClassTeacherAssignment } from './model.js';
import { ownStaffId } from './teacherScope.js';

/** Teaching staff only: active, with a job role flagged canTeach. */
async function assertTeacher(schoolId, staffId, path) {
  await assertSameSchoolRef(Staff, schoolId, staffId, path, { status: 'active' });
  const staff = await Staff.findOne({ _id: staffId, schoolId }).select('jobRoleId').lean();
  const role = await JobRole.findOne({ _id: staff.jobRoleId, schoolId, canTeach: true, status: 'active' }).lean();
  if (!role) throw AppError.validation([{ location: 'body', path, message: 'This staff member\'s job role is not a teaching role' }]);
}

async function resolveSection(schoolId, academicSessionId, sectionId) {
  await requireOpenSession(schoolId, academicSessionId);
  const section = await Section.findOne({ _id: sectionId, schoolId, academicSessionId, status: 'active' }).lean();
  if (!section) throw AppError.validation([{ location: 'body', path: 'sectionId', message: 'Section does not exist in this session' }]);
  return section;
}

/** Visibility: school-wide grants see everything; own/assigned-scope grants see only their own assignments; everything else nothing. */
async function visibility(schoolId, grants, ownField) {
  if (grants.some((g) => g.scope?.type === 'school')) return {};
  if (grants.some((g) => ['own_records', 'assigned_classes'].includes(g.scope?.type))) {
    const me = await ownStaffId(schoolId, grants[0]?.actorId);
    return { [ownField]: me ?? null };
  }
  return null;
}
const emptyPage = { page: 1, limit: 0, total: 0, totalPages: 0 };

export async function listSubjectAssignments(schoolId, grants, query) {
  const extra = await visibility(schoolId, grants, 'teacherStaffId');
  if (!extra) return { data: { assignments: [] }, meta: emptyPage };
  const { items, meta } = await listScoped(SubjectAssignment, schoolId, query, { filterFields: ['academicSessionId', 'classId', 'sectionId', 'subjectId', 'teacherStaffId', 'status'], sortFields: ['startDate', 'createdAt'], defaultSort: '-startDate', extra });
  return { data: { assignments: items }, meta };
}

export async function createSubjectAssignment(schoolId, actorId, body, ctx) {
  const section = await resolveSection(schoolId, body.academicSessionId, body.sectionId);
  await assertSameSchoolRef(Subject, schoolId, body.subjectId, 'subjectId', { status: 'active' });
  await assertTeacher(schoolId, body.teacherStaffId, 'teacherStaffId');
  let a;
  try { a = await SubjectAssignment.create({ ...body, schoolId, classId: section.classId, createdBy: actorId }); }
  catch (err) { if (err.code === 11000) throw AppError.conflict('This subject already has an active teacher in this section. End that assignment first.', 'ALREADY_ASSIGNED'); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'subject_assignments.create', resourceType: 'subject_assignment', resourceId: a._id, changes: { teacherStaffId: String(a.teacherStaffId), sectionId: String(a.sectionId), subjectId: String(a.subjectId) } });
  return { data: { assignment: a.toObject() } };
}

export async function endSubjectAssignment(schoolId, actorId, id, ctx) {
  const a = await SubjectAssignment.findOneAndUpdate({ _id: id, schoolId, status: 'active' }, { $set: { status: 'ended', endDate: new Date(), endedBy: actorId } }, { new: true }).lean();
  if (!a) throw AppError.notFound('Active assignment not found.');
  await recordAudit(ctx, { schoolId, actorId, action: 'subject_assignments.end', resourceType: 'subject_assignment', resourceId: id });
  return { data: { assignment: a } };
}

export async function listClassTeachers(schoolId, grants, query) {
  const extra = await visibility(schoolId, grants, 'staffId');
  if (!extra) return { data: { assignments: [] }, meta: emptyPage };
  const { items, meta } = await listScoped(ClassTeacherAssignment, schoolId, query, { filterFields: ['academicSessionId', 'classId', 'sectionId', 'staffId', 'status'], sortFields: ['startDate', 'createdAt'], defaultSort: '-startDate', extra });
  return { data: { assignments: items }, meta };
}

export async function createClassTeacher(schoolId, actorId, body, ctx) {
  const section = await resolveSection(schoolId, body.academicSessionId, body.sectionId);
  await assertTeacher(schoolId, body.staffId, 'staffId');
  let a;
  try { a = await ClassTeacherAssignment.create({ ...body, schoolId, classId: section.classId, createdBy: actorId }); }
  catch (err) { if (err.code === 11000) throw AppError.conflict('This section already has a class teacher. End that assignment first.', 'ALREADY_ASSIGNED'); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'class_teachers.create', resourceType: 'class_teacher_assignment', resourceId: a._id, changes: { staffId: String(a.staffId), sectionId: String(a.sectionId) } });
  return { data: { assignment: a.toObject() } };
}

export async function endClassTeacher(schoolId, actorId, id, ctx) {
  const a = await ClassTeacherAssignment.findOneAndUpdate({ _id: id, schoolId, status: 'active' }, { $set: { status: 'ended', endDate: new Date(), endedBy: actorId } }, { new: true }).lean();
  if (!a) throw AppError.notFound('Active assignment not found.');
  await recordAudit(ctx, { schoolId, actorId, action: 'class_teachers.end', resourceType: 'class_teacher_assignment', resourceId: id });
  return { data: { assignment: a } };
}
