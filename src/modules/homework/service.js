import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, assertSameSchoolRef, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { requireOpenSession } from '../academicSessions/service.js';
import { Section } from '../sections/model.js';
import { Subject } from '../subjects/model.js';
import { Enrollment } from '../enrollments/model.js';
import { Student } from '../students/model.js';
import { SchoolSettings } from '../schools/settings.model.js';
import { SubjectAssignment } from '../academics/model.js';
import { canAccessSection, resolveSectionScope, ownStaffId } from '../academics/teacherScope.js';
import { Document } from '../documents/model.js';
import { storeDocument, issueDownloadLink } from '../documents/service.js';
import { notifyUsers, notifyStudentsAudience, dbReady } from '../notifications/service.js';
import { userIdsForSections } from '../notifications/recipients.js';
import { Homework, HomeworkSubmission } from './model.js';
import { assertTransition, dueState, feedbackProblem, submissionState, submissionVerdict, validatePublishedEdit } from './rules.js';

const emptyPage = { page: 1, limit: 0, total: 0, totalPages: 0 };
const isSchoolWide = (grants) => grants.some((g) => g.scope?.type === 'school');
const view = (h, now = new Date()) => ({ ...(h.toObject?.() ?? h), dueState: dueState(h, now) });

async function loadVisible(schoolId, grants, id) {
  const hw = await Homework.findOne({ _id: id, schoolId });
  if (!hw) throw AppError.notFound('Homework not found.');
  if (!isSchoolWide(grants)) { const scope = await resolveSectionScope(schoolId, grants); if (!canAccessSection(scope, { _id: hw.sectionId, classId: hw.classId })) throw AppError.notFound('Homework not found.'); }
  return hw;
}
/** Teachers may change only homework of subjects they are assigned to; school-wide holders (e.g. coordinators) may change any. */
async function assertMayEdit(schoolId, grants, hw) {
  if (isSchoolWide(grants)) return;
  const me = await ownStaffId(schoolId, grants[0]?.actorId);
  if (!me || String(me) !== String(hw.teacherStaffId)) throw AppError.forbidden('Only the assigned subject teacher can change this homework.');
}

export async function listHomework(schoolId, grants, query) {
  const scope = isSchoolWide(grants) ? { mode: 'all' } : await resolveSectionScope(schoolId, grants);
  if (scope.mode === 'none') return { data: { homework: [] }, meta: emptyPage };
  const extra = scope.mode === 'limited' ? { $and: [{ $or: [{ sectionId: { $in: scope.sectionIds } }, { classId: { $in: scope.classIds } }] }] } : {};
  if (query.dueBefore || query.dueAfter) extra.dueAt = { ...(query.dueBefore && { $lt: query.dueBefore }), ...(query.dueAfter && { $gt: query.dueAfter }) };
  const { items, meta } = await listScoped(Homework, schoolId, query, { filterFields: ['academicSessionId', 'sectionId', 'subjectId', 'status'], searchFields: ['title'], sortFields: ['dueAt', 'createdAt'], defaultSort: '-dueAt', extra });
  const now = new Date();
  return { data: { homework: items.map((h) => view(h, now)) }, meta };
}

export async function createHomework(schoolId, grants, actorId, body, ctx) {
  await requireOpenSession(schoolId, body.academicSessionId);
  const section = await Section.findOne({ _id: body.sectionId, schoolId, academicSessionId: body.academicSessionId, status: 'active' }).lean();
  if (!section) throw AppError.validation([{ location: 'body', path: 'sectionId', message: 'Section does not exist in this session' }]);
  await assertSameSchoolRef(Subject, schoolId, body.subjectId, 'subjectId', { status: 'active' });
  const asg = await SubjectAssignment.findOne({ schoolId, sectionId: section._id, subjectId: body.subjectId, status: 'active' }).lean();
  if (!asg) throw AppError.conflict('No teacher is assigned to this subject in this section.', 'NO_ASSIGNED_TEACHER');
  if (!isSchoolWide(grants)) { const me = await ownStaffId(schoolId, grants[0]?.actorId); if (!me || String(me) !== String(asg.teacherStaffId)) throw AppError.forbidden('You are not assigned to teach this subject in this section.'); }
  if (body.dueAt <= new Date()) throw AppError.validation([{ location: 'body', path: 'dueAt', message: 'The due date must be in the future' }]);
  const hw = await Homework.create({ ...body, schoolId, classId: section.classId, teacherStaffId: asg.teacherStaffId, createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'homework.create', resourceType: 'homework', resourceId: hw._id, changes: { sectionId: String(section._id), subjectId: String(body.subjectId) } });
  return { data: { homework: view(hw) } };
}

export async function getHomework(schoolId, grants, id) {
  const hw = await loadVisible(schoolId, grants, id);
  const [counts, docs] = await Promise.all([HomeworkSubmission.aggregate([{ $match: { homeworkId: hw._id } }, { $group: { _id: '$status', n: { $sum: 1 } } }]), Document.find({ schoolId, ownerType: 'homework', ownerId: hw._id }).select('category originalName mimeType sizeBytes').lean()]);
  return { data: { homework: view(hw), submissionCounts: Object.fromEntries(counts.map((c) => [c._id, c.n])), resources: docs } };
}

export async function updateHomework(schoolId, grants, actorId, id, body, ctx) {
  const hw = await loadVisible(schoolId, grants, id); await assertMayEdit(schoolId, grants, hw);
  if (['closed', 'archived'].includes(hw.status)) throw AppError.conflict('Closed homework is read-only.', 'HOMEWORK_LOCKED');
  if (hw.status === 'published') { const problem = validatePublishedEdit(hw, body); if (problem) throw AppError.conflict(problem, 'HOMEWORK_PUBLISHED'); }
  if (body.dueAt && body.dueAt <= new Date()) throw AppError.validation([{ location: 'body', path: 'dueAt', message: 'The due date must be in the future' }]);
  const before = hw.toObject(); hw.set(body); await hw.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'homework.update', resourceType: 'homework', resourceId: id, changes: changedFields(before, hw.toObject(), ['title', 'description', 'dueAt', 'maxMarks', 'allowLate']) });
  return { data: { homework: view(hw) } };
}

async function transition(schoolId, grants, actorId, id, to, ctx, extra = {}) {
  const hw = await loadVisible(schoolId, grants, id); await assertMayEdit(schoolId, grants, hw);
  assertTransition(hw.status, to);
  if (to === 'published' && hw.dueAt <= new Date()) throw AppError.validation([{ location: 'body', path: 'dueAt', message: 'Extend the due date before publishing' }]);
  const updated = await Homework.findOneAndUpdate({ _id: id, schoolId, status: hw.status }, { $set: { status: to, ...extra } }, { new: true });
  if (!updated) throw AppError.conflict('Homework changed concurrently.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: `homework.${to}`, resourceType: 'homework', resourceId: id });
  return updated;
}
export async function publishHomework(schoolId, grants, actorId, id, ctx) {
  const hw = await transition(schoolId, grants, actorId, id, 'published', ctx, { publishedAt: new Date() });
  const subject = (await Subject.findOne({ _id: hw.subjectId, schoolId }).select('name').lean())?.name ?? '';
  let notified = 0;
  if (dbReady()) { // best effort; never fails publication
    const userIds = await userIdsForSections(schoolId, [hw.sectionId]).catch(() => []);
    const r = await notifyUsers({ schoolId, userIds, templateKey: 'homework_published', vars: { subject }, dedupeKey: `homework:${hw._id}:published`, data: { homeworkId: String(hw._id) } });
    notified = (r.inApp ?? 0) + (r.queued ?? 0);
  }
  return { data: { homework: view(hw), notified } };
}
export async function closeHomework(schoolId, grants, actorId, id, ctx) { return { data: { homework: view(await transition(schoolId, grants, actorId, id, 'closed', ctx, { closedAt: new Date() })) } }; }
export async function archiveHomework(schoolId, grants, actorId, id, ctx) { return { data: { homework: view(await transition(schoolId, grants, actorId, id, 'archived', ctx)) } }; }

// ---------------- teacher view of submissions
export async function listSubmissions(schoolId, grants, id) {
  const hw = await loadVisible(schoolId, grants, id);
  const [roster, subs] = await Promise.all([Enrollment.find({ schoolId, sectionId: hw.sectionId, status: 'active' }).select('studentId').lean(), HomeworkSubmission.find({ schoolId, homeworkId: hw._id }).lean()]);
  const by = new Map(subs.map((s) => [String(s.studentId), s]));
  const students = await Student.find({ schoolId, _id: { $in: roster.map((r) => r.studentId) } }).select('firstName lastName admissionNumber').sort({ firstName: 1 }).lean();
  const rows = students.map((st) => { const sub = by.get(String(st._id)); return { studentId: st._id, name: `${st.firstName} ${st.lastName}`, admissionNumber: st.admissionNumber, state: submissionState(sub), submission: sub ?? null }; });
  const tally = rows.reduce((a, r) => ({ ...a, [r.state]: (a[r.state] ?? 0) + 1 }), {});
  return { data: { homework: view(hw), tally, students: rows } };
}

export async function giveFeedback(schoolId, grants, actorId, id, submissionId, body, ctx) {
  const hw = await loadVisible(schoolId, grants, id); await assertMayEdit(schoolId, grants, hw);
  const problem = feedbackProblem(body, hw.maxMarks);
  if (problem) throw AppError.validation([{ location: 'body', path: 'marks', message: problem }]);
  const sub = await HomeworkSubmission.findOneAndUpdate({ _id: submissionId, schoolId, homeworkId: hw._id }, { $set: { status: 'graded', feedback: body.feedback, marks: body.marks ?? null, gradedBy: actorId, gradedAt: new Date() } }, { new: true });
  if (!sub) throw AppError.notFound('Submission not found.');
  await recordAudit(ctx, { schoolId, actorId, action: 'homework.feedback', resourceType: 'homework_submission', resourceId: submissionId });
  await notifyStudentsAudience({ schoolId, studentIds: [sub.studentId], templateKey: 'homework_graded', dedupeKey: `submission:${sub._id}:graded:${sub.revision}`, data: { homeworkId: String(hw._id) } });
  return { data: { submission: sub.toObject() } };
}

// ---------------- resources (teacher uploads, restricted to the homework's own teacher)
export async function uploadResource(schoolId, grants, actorId, id, { category, file }, ctx) {
  const hw = await loadVisible(schoolId, grants, id); await assertMayEdit(schoolId, grants, hw);
  if (['closed', 'archived'].includes(hw.status)) throw AppError.conflict('Closed homework is read-only.', 'HOMEWORK_LOCKED');
  return storeDocument({ schoolId, actorId, ownerType: 'homework', ownerId: hw._id, category, file }, ctx);
}
export async function resourceLink(schoolId, grants, actorId, id, docId, ctx) {
  const hw = await loadVisible(schoolId, grants, id);
  const doc = await Document.findOne({ _id: docId, schoolId, ownerType: 'homework', ownerId: hw._id }).lean();
  if (!doc) throw AppError.notFound('Document not found.');
  return issueDownloadLink({ schoolId, actorId, doc }, ctx);
}

// ---------------- student-facing logic (used by the student and parent portals; the CALLER has already proven which student)
export async function studentHomework(schoolId, student) {
  const sectionId = student.current?.sectionId;
  if (!sectionId || student.status !== 'active') return { data: { homework: [] } };
  const hws = await Homework.find({ schoolId, sectionId, status: { $in: ['published', 'closed'] } }).sort({ dueAt: -1 }).limit(100).lean();
  const subs = await HomeworkSubmission.find({ schoolId, studentId: student._id, homeworkId: { $in: hws.map((h) => h._id) } }).lean();
  const by = new Map(subs.map((s) => [String(s.homeworkId), s])); const now = new Date();
  const subjects = new Map((await Subject.find({ schoolId, _id: { $in: hws.map((h) => h.subjectId) } }).select('name').lean()).map((s) => [String(s._id), s.name]));
  return { data: { homework: hws.map((h) => ({ id: h._id, title: h.title, description: h.description, subject: subjects.get(String(h.subjectId)) ?? null, dueAt: h.dueAt, maxMarks: h.maxMarks, status: h.status, dueState: dueState(h, now),
    submission: by.get(String(h._id)) ? { state: submissionState(by.get(String(h._id))), submittedAt: by.get(String(h._id)).lastSubmittedAt, late: by.get(String(h._id)).late, feedback: by.get(String(h._id)).feedback ?? null, marks: by.get(String(h._id)).marks ?? null } : { state: 'missing' } })) } };
}
/** Homework visible to this student: published/closed AND in the student's CURRENT section. Anything else is 404. */
export async function studentHomeworkOrThrow(schoolId, student, homeworkId) {
  const hw = await Homework.findOne({ _id: homeworkId, schoolId, sectionId: student.current?.sectionId, status: { $in: ['published', 'closed'] } });
  if (!hw || student.status !== 'active') throw AppError.notFound('Homework not found.');
  return hw;
}
export async function submitHomework(schoolId, student, homeworkId, { text }, ctx) {
  const hw = await studentHomeworkOrThrow(schoolId, student, homeworkId);
  const existing = await HomeworkSubmission.findOne({ homeworkId: hw._id, studentId: student._id });
  const settings = await SchoolSettings.findOne({ schoolId }).lean();
  const verdict = submissionVerdict({ homework: hw, existing, lateAllowed: settings?.portal?.lateSubmissionsAllowed ?? true });
  if (!verdict.ok) throw AppError.conflict(verdict.message, verdict.code);
  const now = new Date();
  const sub = existing
    ? await HomeworkSubmission.findOneAndUpdate({ _id: existing._id, status: 'submitted' }, { $set: { text, lastSubmittedAt: now, late: existing.late || verdict.late }, $inc: { revision: 1 } }, { new: true })
    : await HomeworkSubmission.create({ schoolId, homeworkId: hw._id, studentId: student._id, enrollmentId: student.current.enrollmentId, text, submittedAt: now, lastSubmittedAt: now, late: verdict.late }).catch((err) => { if (err.code === 11000) return null; throw err; });
  if (!sub) throw AppError.conflict('Your submission was saved or graded at the same time. Reload and retry.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId: student.userId, action: 'homework.submit', resourceType: 'homework_submission', resourceId: sub._id, changes: { homeworkId: String(hw._id), late: sub.late, revision: sub.revision } });
  return { data: { submission: { id: sub._id, state: submissionState(sub), late: sub.late, revision: sub.revision, submittedAt: sub.lastSubmittedAt } } };
}
export async function uploadSubmissionFile(schoolId, student, homeworkId, file, ctx) {
  const hw = await studentHomeworkOrThrow(schoolId, student, homeworkId);
  const sub = await HomeworkSubmission.findOne({ homeworkId: hw._id, studentId: student._id });
  if (!sub) throw AppError.conflict('Submit your answer first, then attach files.', 'NO_SUBMISSION');
  if (sub.status === 'graded') throw AppError.conflict('This submission has been graded.', 'ALREADY_GRADED');
  return storeDocument({ schoolId, actorId: student.userId, ownerType: 'homework_submission', ownerId: sub._id, category: 'submission', file }, ctx);
}
export async function studentResourceLink(schoolId, student, homeworkId, docId, actorId, ctx) {
  const hw = await studentHomeworkOrThrow(schoolId, student, homeworkId);
  const doc = await Document.findOne({ _id: docId, schoolId, ownerType: 'homework', ownerId: hw._id }).lean();
  if (!doc) throw AppError.notFound('Document not found.');
  return issueDownloadLink({ schoolId, actorId, doc }, ctx);
}
export async function studentResources(schoolId, student, homeworkId) {
  const hw = await studentHomeworkOrThrow(schoolId, student, homeworkId);
  return { data: { resources: await Document.find({ schoolId, ownerType: 'homework', ownerId: hw._id }).select('category originalName mimeType sizeBytes').lean() } };
}
export { getOr404 };
