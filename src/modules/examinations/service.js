import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, assertSameSchoolRef, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { requireOpenSession } from '../academicSessions/service.js';
import { SchoolClass } from '../classes/model.js';
import { Section } from '../sections/model.js';
import { Subject } from '../subjects/model.js';
import { Location } from '../locations/model.js';
import { GradingScheme } from '../grading/model.js';
import { Enrollment } from '../enrollments/model.js';
import { Student } from '../students/model.js';
import { SchoolSettings } from '../schools/settings.model.js';
import { SubjectAssignment } from '../academics/model.js';
import { canAccessSection, ownStaffId, resolveSectionScope } from '../academics/teacherScope.js';
import { hasPermission } from '../permissions/service.js';
import { notifyStudentsAudience } from '../notifications/service.js';
import { Exam, ExamSubject, ExamMark, ExamRemark, ExamResult, ExamResultVersion, ExamResultCorrection } from './model.js';
import { canMoveExamSubject, computeResult, missingMarkRows, validateMarkEntries, hasAtMost2Decimals } from './rules.js';

const emptyPage = { page: 1, limit: 0, total: 0, totalPages: 0 };
const isSchoolWide = (grants) => grants.some((g) => g.scope?.type === 'school');
const invalid = (path, message, location = 'body') => AppError.validation([{ location, path, message }]);

// ---------------- exams
export const listExams = async (schoolId, query) => {
  const { items, meta } = await listScoped(Exam, schoolId, query, { filterFields: ['academicSessionId', 'status', 'type'], searchFields: ['name'], sortFields: ['startDate', 'name', 'createdAt'], defaultSort: '-startDate' });
  return { data: { exams: items }, meta };
};

async function validateExamRefs(schoolId, body) {
  const session = await requireOpenSession(schoolId, body.academicSessionId);
  if (body.startDate < session.startDate || body.endDate > session.endDate) throw invalid('startDate', 'Exam dates must fall within the academic session');
  if (body.classIds) {
    const n = await SchoolClass.countDocuments({ _id: { $in: body.classIds }, schoolId, status: 'active' });
    if (n !== new Set(body.classIds.map(String)).size) throw invalid('classIds', 'One or more classes do not exist in this school');
  }
  if (body.gradingSchemeId) await assertSameSchoolRef(GradingScheme, schoolId, body.gradingSchemeId, 'gradingSchemeId', { status: 'active' });
}

export async function createExam(schoolId, actorId, body, ctx) {
  await validateExamRefs(schoolId, body);
  const exam = await Exam.create({ ...body, schoolId, createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'exams.create', resourceType: 'exam', resourceId: exam._id, changes: { name: exam.name } });
  return { data: { exam: exam.toObject() } };
}

export async function getExam(schoolId, id) {
  const exam = await getOr404(Exam, schoolId, id, 'Exam');
  const subjects = await ExamSubject.aggregate([{ $match: { examId: exam._id } }, { $group: { _id: '$status', n: { $sum: 1 } } }]);
  return { data: { exam: exam.toObject(), subjectStatusCounts: Object.fromEntries(subjects.map((s) => [s._id, s.n])) } };
}

export async function updateExam(schoolId, actorId, id, body, ctx) {
  const exam = await getOr404(Exam, schoolId, id, 'Exam');
  if (!['draft', 'scheduled'].includes(exam.status)) throw AppError.conflict('This exam can no longer be edited.', 'INVALID_STATE_TRANSITION');
  if (body.classIds && exam.status !== 'draft') throw AppError.conflict('Classes can only change while the exam is a draft.', 'INVALID_STATE_TRANSITION');
  const merged = { academicSessionId: exam.academicSessionId, startDate: body.startDate ?? exam.startDate, endDate: body.endDate ?? exam.endDate, classIds: body.classIds, gradingSchemeId: body.gradingSchemeId };
  if (merged.endDate < merged.startDate) throw invalid('endDate', 'endDate must not be before startDate');
  await validateExamRefs(schoolId, merged);
  if (body.gradingSchemeId && await ExamSubject.exists({ examId: exam._id, status: { $ne: 'draft' } })) throw AppError.conflict('The grading scheme cannot change once marks are submitted.', 'INVALID_STATE_TRANSITION');
  const before = exam.toObject();
  exam.set(body);
  await exam.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'exams.update', resourceType: 'exam', resourceId: id, changes: changedFields(before, exam.toObject(), ['name', 'type', 'classIds', 'gradingSchemeId', 'startDate', 'endDate']) });
  return { data: { exam: exam.toObject() } };
}

/** Upsert-only schedule: add or adjust (section, subject) papers. Existing papers cannot be removed once created. */
export async function setSchedule(schoolId, actorId, id, { entries }, ctx) {
  const exam = await getOr404(Exam, schoolId, id, 'Exam');
  if (!['draft', 'scheduled'].includes(exam.status)) throw AppError.conflict('The schedule is locked.', 'INVALID_STATE_TRANSITION');
  const seen = new Set();
  for (const [i, e] of entries.entries()) {
    const k = `${e.sectionId}|${e.subjectId}`;
    if (seen.has(k)) throw invalid(`entries.${i}`, 'Duplicate section and subject');
    seen.add(k);
    if (e.examDate < exam.startDate || e.examDate > exam.endDate) throw invalid(`entries.${i}.examDate`, 'Date must fall within the exam period');
    if (!hasAtMost2Decimals(e.maxMarks) || !hasAtMost2Decimals(e.passMarks)) throw invalid(`entries.${i}.maxMarks`, 'At most 2 decimal places');
  }
  const sections = await Section.find({ _id: { $in: [...new Set(entries.map((e) => String(e.sectionId)))] }, schoolId, academicSessionId: exam.academicSessionId, status: 'active' }).lean();
  const byId = new Map(sections.map((s) => [String(s._id), s]));
  const classSet = new Set(exam.classIds.map(String));
  for (const [i, e] of entries.entries()) {
    const sec = byId.get(String(e.sectionId));
    if (!sec || !classSet.has(String(sec.classId))) throw invalid(`entries.${i}.sectionId`, 'Section does not belong to a class in this exam');
  }
  const subjIds = [...new Set(entries.map((e) => String(e.subjectId)))];
  if (await Subject.countDocuments({ _id: { $in: subjIds }, schoolId, status: 'active' }) !== subjIds.length) throw invalid('entries.subjectId', 'One or more subjects do not exist in this school');
  for (const [i, e] of entries.entries()) if (e.roomId) await assertSameSchoolRef(Location, schoolId, e.roomId, `entries.${i}.roomId`, { type: 'room', status: 'active' });

  for (const e of entries) {
    const sec = byId.get(String(e.sectionId));
    const existing = await ExamSubject.findOne({ examId: exam._id, sectionId: e.sectionId, subjectId: e.subjectId });
    if (existing) {
      if (existing.status !== 'draft') throw AppError.conflict('A paper whose marks were submitted cannot be rescheduled.', 'INVALID_STATE_TRANSITION');
      if (e.maxMarks < existing.maxMarks && await ExamMark.exists({ examSubjectId: existing._id, marks: { $gt: e.maxMarks } })) throw AppError.conflict('Existing marks exceed the new maximum.', 'INVALID_STATE_TRANSITION');
      existing.set({ maxMarks: e.maxMarks, passMarks: e.passMarks, examDate: e.examDate, startTime: e.startTime, endTime: e.endTime, roomId: e.roomId ?? null });
      await existing.save();
    } else {
      await ExamSubject.create({ ...e, roomId: e.roomId ?? null, schoolId, examId: exam._id, academicSessionId: exam.academicSessionId, classId: sec.classId });
    }
  }
  if (exam.status === 'draft') { exam.status = 'scheduled'; await exam.save(); }
  await recordAudit(ctx, { schoolId, actorId, action: 'exams.schedule', resourceType: 'exam', resourceId: id, changes: { papers: entries.length } });
  return { data: { exam: exam.toObject(), papers: await ExamSubject.countDocuments({ examId: exam._id }) } };
}

// ---------------- exam subjects & marks
async function loadExamSubject(schoolId, grants, id, { requireAssignment = false } = {}) {
  const es = await ExamSubject.findOne({ _id: id, schoolId });
  if (!es) throw AppError.notFound('Exam paper not found.');
  if (isSchoolWide(grants)) return es;
  const scope = await resolveSectionScope(schoolId, grants);
  if (!canAccessSection(scope, { _id: es.sectionId, classId: es.classId })) throw AppError.notFound('Exam paper not found.');
  if (requireAssignment) { // teachers: only subjects they are assigned to teach in that section
    const me = await ownStaffId(schoolId, grants[0]?.actorId);
    if (!me || !(await SubjectAssignment.exists({ schoolId, sectionId: es.sectionId, subjectId: es.subjectId, teacherStaffId: me, status: 'active' }))) throw AppError.forbidden('You are not assigned to teach this subject in this section.');
  }
  return es;
}

export async function listExamSubjects(schoolId, grants, query) {
  const scope = isSchoolWide(grants) ? { mode: 'all' } : await resolveSectionScope(schoolId, grants);
  if (scope.mode === 'none') return { data: { papers: [] }, meta: emptyPage };
  const extra = scope.mode === 'limited' ? { $and: [{ $or: [{ sectionId: { $in: scope.sectionIds } }, { classId: { $in: scope.classIds } }] }] } : {};
  const { items, meta } = await listScoped(ExamSubject, schoolId, query, { filterFields: ['examId', 'sectionId', 'subjectId', 'status'], sortFields: ['examDate', 'createdAt'], defaultSort: 'examDate', extra });
  return { data: { papers: items }, meta };
}

const rosterEnrollments = (schoolId, sectionId) => Enrollment.find({ schoolId, sectionId, status: 'active' }).select('studentId rollNumber').lean();

export async function getMarks(schoolId, grants, id, { assignmentRequired }) {
  const es = await loadExamSubject(schoolId, grants, id, { requireAssignment: assignmentRequired });
  const [marks, roster] = await Promise.all([ExamMark.find({ schoolId, examSubjectId: es._id }).lean(), rosterEnrollments(schoolId, es.sectionId)]);
  const studentIds = es.status === 'draft' ? roster.map((r) => r.studentId) : marks.map((m) => m.studentId);
  const students = await Student.find({ schoolId, _id: { $in: studentIds } }).select('firstName lastName admissionNumber').sort({ firstName: 1 }).lean();
  const byStudent = new Map(marks.map((m) => [String(m.studentId), m]));
  return { data: { paper: es.toObject(), roster: students.map((s) => ({ studentId: s._id, name: `${s.firstName} ${s.lastName}`, admissionNumber: s.admissionNumber, mark: byStudent.get(String(s._id)) ?? null })) } };
}

export async function enterMarks(schoolId, grants, actorId, id, { entries }, ctx) {
  const es = await loadExamSubject(schoolId, grants, id, { requireAssignment: !isSchoolWide(grants) });
  const exam = await Exam.findOne({ _id: es.examId, schoolId }).select('status').lean();
  if (exam.status !== 'scheduled') throw AppError.conflict('Marks can only be entered while the exam is scheduled.', 'EXAM_NOT_OPEN');
  if (es.status !== 'draft') throw AppError.conflict('Submitted marks are locked. Ask a reviewer to return them.', 'MARKS_LOCKED');
  const roster = await rosterEnrollments(schoolId, es.sectionId);
  const enrollmentByStudent = new Map(roster.map((r) => [String(r.studentId), r._id]));
  const problems = validateMarkEntries(entries, { maxMarks: es.maxMarks, rosterIds: new Set(enrollmentByStudent.keys()) });
  if (problems.length) throw AppError.validation(problems.map((p) => ({ location: 'body', path: `entries.${p.index}.${p.path}`, message: p.message })));
  await ExamMark.bulkWrite(entries.map((e) => ({ updateOne: { filter: { examSubjectId: es._id, studentId: e.studentId },
    update: { $set: { schoolId, examId: es.examId, enrollmentId: enrollmentByStudent.get(String(e.studentId)), status: e.status, marks: e.status === 'present' ? e.marks : null, enteredBy: actorId } }, upsert: true } })));
  await recordAudit(ctx, { schoolId, actorId, action: 'marks.enter', resourceType: 'exam_subject', resourceId: id, changes: { entries: entries.length } });
  return { data: { saved: entries.length } };
}

export async function submitMarks(schoolId, grants, actorId, id, ctx) {
  const es = await loadExamSubject(schoolId, grants, id, { requireAssignment: !isSchoolWide(grants) });
  if (!canMoveExamSubject(es.status, 'submitted')) throw AppError.conflict('Marks have already been submitted.', 'ALREADY_SUBMITTED');
  const [roster, marks] = await Promise.all([rosterEnrollments(schoolId, es.sectionId), ExamMark.find({ schoolId, examSubjectId: es._id }).select('studentId').lean()]);
  const missing = missingMarkRows(new Set(roster.map((r) => String(r.studentId))), new Set(marks.map((m) => String(m.studentId))));
  if (missing.length) { const e = AppError.conflict(`${missing.length} student(s) have no marks entry.`, 'MARKS_INCOMPLETE'); e.details = missing.map((studentId) => ({ path: 'studentId', message: studentId })); throw e; }
  const claimed = await ExamSubject.findOneAndUpdate({ _id: id, schoolId, status: 'draft' }, { $set: { status: 'submitted', submittedBy: actorId, submittedAt: new Date() } }, { new: true });
  if (!claimed) throw AppError.conflict('Marks have already been submitted.', 'ALREADY_SUBMITTED');
  await recordAudit(ctx, { schoolId, actorId, action: 'marks.submit', resourceType: 'exam_subject', resourceId: id });
  return { data: { paper: claimed.toObject() } };
}

/** Separation of duties: the person who submitted marks cannot review them. */
export async function reviewMarks(schoolId, grants, actorId, id, body, ctx) {
  const es = await loadExamSubject(schoolId, grants, id);
  if (es.submittedBy && String(es.submittedBy) === String(actorId)) throw AppError.forbidden('You cannot review marks you submitted.', 'SEPARATION_OF_DUTIES');
  const to = body.decision === 'approve' ? 'approved' : 'draft';
  if (!canMoveExamSubject(es.status, to)) throw AppError.conflict('Only submitted marks can be reviewed.', 'INVALID_STATE_TRANSITION');
  const updated = await ExamSubject.findOneAndUpdate({ _id: id, schoolId, status: 'submitted' }, { $set: { status: to, reviewedBy: actorId, reviewedAt: new Date(), reviewNote: body.note ?? null } }, { new: true });
  if (!updated) throw AppError.conflict('The paper changed concurrently.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: `marks.${body.decision}`, resourceType: 'exam_subject', resourceId: id, reason: body.note });
  return { data: { paper: updated.toObject() } };
}

// ---------------- remarks (before publication only)
export async function setRemark(schoolId, grants, actorId, access, id, body, ctx) {
  const exam = await getOr404(Exam, schoolId, id, 'Exam');
  if (exam.status === 'results_published') throw AppError.conflict('Results are published; remarks can no longer change.', 'INVALID_STATE_TRANSITION');
  const enr = await Enrollment.findOne({ schoolId, studentId: body.studentId, status: 'active', classId: { $in: exam.classIds } }).select('sectionId classId').lean();
  if (!enr) throw invalid('studentId', 'Student is not enrolled in a class of this exam');
  const set = {};
  if (body.teacherRemark !== undefined) {
    if (!hasPermission(access.grants, 'marks.enter')) throw AppError.forbidden();
    if (!isSchoolWide(grants)) { const scope = await resolveSectionScope(schoolId, grants); if (!canAccessSection(scope, { _id: enr.sectionId, classId: enr.classId })) throw AppError.notFound('Student not found.'); }
    set.teacherRemark = body.teacherRemark;
  }
  if (body.principalRemark !== undefined) {
    if (!hasPermission(access.grants, 'results.publish')) throw AppError.forbidden();
    set.principalRemark = body.principalRemark;
  }
  await ExamRemark.updateOne({ examId: exam._id, studentId: body.studentId }, { $set: { ...set, schoolId } }, { upsert: true });
  await recordAudit(ctx, { schoolId, actorId, action: 'exams.remark', resourceType: 'exam', resourceId: id, changes: { studentId: String(body.studentId), fields: Object.keys(set) } });
  return { data: { saved: true } };
}

// ---------------- publication
/**
 * Publishes results. Requires every paper approved. Retry-safe: the exam is claimed (scheduled -> publishing), results are
 * inserted with a unique (exam, student) key so a retry after a crash only adds what is missing, then the exam is finalised.
 */
export async function publishResults(schoolId, actorId, id, ctx) {
  const exam = await getOr404(Exam, schoolId, id, 'Exam');
  if (exam.status === 'results_published') throw AppError.conflict('Results are already published.', 'ALREADY_PUBLISHED');
  if (!['scheduled', 'publishing'].includes(exam.status)) throw AppError.conflict('The exam has no schedule yet.', 'INVALID_STATE_TRANSITION');
  const papers = await ExamSubject.find({ examId: exam._id, schoolId }).lean();
  if (!papers.length) throw AppError.conflict('The exam has no papers.', 'EXAM_EMPTY');
  const pending = papers.filter((p) => p.status !== 'approved');
  if (pending.length) { const e = AppError.conflict(`${pending.length} paper(s) are not approved.`, 'PAPERS_NOT_APPROVED'); e.details = pending.map((p) => ({ path: String(p._id), message: p.status })); throw e; }
  if (exam.status === 'scheduled') {
    const claimed = await Exam.findOneAndUpdate({ _id: id, schoolId, status: 'scheduled' }, { $set: { status: 'publishing' } });
    if (!claimed) throw AppError.conflict('Another publication is in progress.', 'VERSION_CONFLICT');
  }
  const scheme = await GradingScheme.findOne({ _id: exam.gradingSchemeId, schoolId }).lean();
  const [marks, remarks] = await Promise.all([ExamMark.find({ schoolId, examId: exam._id }).lean(), ExamRemark.find({ schoolId, examId: exam._id }).lean()]);
  const paperById = new Map(papers.map((p) => [String(p._id), p]));
  const remarkBy = new Map(remarks.map((r) => [String(r.studentId), r]));
  const perStudent = new Map();
  for (const m of marks) {
    const p = paperById.get(String(m.examSubjectId));
    if (!p) continue;
    const entry = perStudent.get(String(m.studentId)) ?? { studentId: m.studentId, enrollmentId: m.enrollmentId, sectionId: p.sectionId, classId: p.classId, subjects: [] };
    entry.subjects.push({ subjectId: p.subjectId, examSubjectId: p._id, maxMarks: p.maxMarks, passMarks: p.passMarks, status: m.status, marks: m.marks });
    perStudent.set(String(m.studentId), entry);
  }
  const now = new Date();
  const docs = [...perStudent.values()].map((s) => ({ schoolId, examId: exam._id, studentId: s.studentId, enrollmentId: s.enrollmentId, sectionId: s.sectionId, classId: s.classId,
    ...computeResult(s.subjects, scheme), teacherRemark: remarkBy.get(String(s.studentId))?.teacherRemark, principalRemark: remarkBy.get(String(s.studentId))?.principalRemark, publishedAt: now }));
  if (docs.length) {
    await ExamResult.insertMany(docs, { ordered: false }).catch((err) => {
      const dupOnly = err.writeErrors?.length > 0 && err.writeErrors.every((w) => (w.err?.code ?? w.code) === 11000); // retry: rows that already exist are fine
      if (!dupOnly && err.code !== 11000) throw err;
    });
  }
  await Exam.updateOne({ _id: id, schoolId }, { $set: { status: 'results_published', publishedAt: now, publishedBy: actorId } });
  await recordAudit(ctx, { schoolId, actorId, action: 'results.publish', resourceType: 'exam', resourceId: id, changes: { students: docs.length } });
  await notifyStudentsAudience({ schoolId, studentIds: docs.map((d) => d.studentId), templateKey: 'results_published', dedupeKey: `exam:${id}:results`, data: { examId: String(id) } }); // best effort
  return { data: { published: docs.length } };
}

// ---------------- results, report cards
async function resultScope(schoolId, grants) {
  return isSchoolWide(grants) ? { mode: 'all' } : resolveSectionScope(schoolId, grants);
}
export async function listResults(schoolId, grants, query) {
  const scope = await resultScope(schoolId, grants);
  if (scope.mode === 'none') return { data: { results: [] }, meta: emptyPage };
  const extra = scope.mode === 'limited' ? { $and: [{ $or: [{ sectionId: { $in: scope.sectionIds } }, { classId: { $in: scope.classIds } }] }] } : {};
  const { items, meta } = await listScoped(ExamResult, schoolId, query, { filterFields: ['examId', 'sectionId', 'studentId'], sortFields: ['percentage', 'createdAt'], defaultSort: '-percentage', extra });
  return { data: { results: items }, meta };
}
async function loadResult(schoolId, grants, id) {
  const r = await ExamResult.findOne({ _id: id, schoolId });
  if (!r) throw AppError.notFound('Result not found.');
  const scope = await resultScope(schoolId, grants);
  if (!canAccessSection(scope, { _id: r.sectionId, classId: r.classId })) throw AppError.notFound('Result not found.');
  return r;
}
export async function reportCard(schoolId, grants, { examId, studentId }) {
  const result = await ExamResult.findOne({ schoolId, examId, studentId });
  if (!result) throw AppError.notFound('No published result for this student and exam.');
  const scope = await resultScope(schoolId, grants);
  if (!canAccessSection(scope, { _id: result.sectionId, classId: result.classId })) throw AppError.notFound('No published result for this student and exam.');
  const [exam, student] = await Promise.all([Exam.findOne({ _id: examId, schoolId }).select('name type startDate endDate').lean(), Student.findOne({ _id: studentId, schoolId }).select('firstName lastName admissionNumber').lean()]);
  return { data: { exam, student, result: result.toObject() } };
}

// ---------------- corrections after publication (versioned, optionally two-person)
async function applyCorrection(schoolId, actorId, result, corr, ctx) {
  const mark = await ExamMark.findOne({ schoolId, examId: result.examId, studentId: result.studentId, examSubjectId: result.subjects.find((s) => String(s.subjectId) === String(corr.subjectId))?.examSubjectId });
  if (!mark) throw AppError.notFound('Mark not found.');
  const scheme = await GradingScheme.findOne({ _id: (await Exam.findById(result.examId).select('gradingSchemeId').lean()).gradingSchemeId, schoolId }).lean();
  const previous = result.toObject();
  await ExamResultVersion.create({ schoolId, resultId: result._id, version: result.version, snapshot: { subjects: previous.subjects, totalObtained: previous.totalObtained, totalMax: previous.totalMax, percentage: previous.percentage, grade: previous.grade, resultStatus: previous.resultStatus }, reason: corr.reason, by: actorId });
  mark.status = corr.after.status; mark.marks = corr.after.marks ?? null; mark.enteredBy = actorId;
  await mark.save();
  const subjects = result.subjects.map((s) => (String(s.subjectId) === String(corr.subjectId)
    ? { subjectId: s.subjectId, examSubjectId: s.examSubjectId, maxMarks: s.maxMarks, passMarks: s.passMarks, status: corr.after.status, marks: corr.after.marks ?? null }
    : { subjectId: s.subjectId, examSubjectId: s.examSubjectId, maxMarks: s.maxMarks, passMarks: s.passMarks, status: s.status, marks: s.marks }));
  const next = await ExamResult.findOneAndUpdate({ _id: result._id, schoolId, version: result.version }, { $set: computeResult(subjects, scheme), $inc: { version: 1 } }, { new: true });
  if (!next) throw AppError.conflict('The result changed concurrently.', 'VERSION_CONFLICT');
  await ExamResultCorrection.updateOne({ _id: corr._id }, { $set: { status: 'applied', decidedBy: actorId, decidedAt: new Date() } });
  await recordAudit(ctx, { schoolId, actorId, action: 'results.correct', resourceType: 'exam_result', resourceId: result._id, reason: corr.reason, changes: { subjectId: String(corr.subjectId), before: corr.before, after: corr.after, version: next.version } });
  return next;
}

export async function requestCorrection(schoolId, grants, actorId, id, body, ctx) {
  const result = await loadResult(schoolId, grants, id);
  const row = result.subjects.find((s) => String(s.subjectId) === String(body.subjectId));
  if (!row) throw invalid('subjectId', 'Subject is not part of this result');
  if (body.status === 'present') {
    if (body.marks === undefined || body.marks === null) throw invalid('marks', 'Marks are required for a present student');
    if (body.marks > row.maxMarks) throw invalid('marks', `Marks cannot exceed the maximum (${row.maxMarks})`);
    if (!hasAtMost2Decimals(body.marks)) throw invalid('marks', 'At most 2 decimal places');
  } else if (body.marks !== undefined && body.marks !== null) throw invalid('marks', `Marks must be empty for ${body.status} students`);
  const after = { status: body.status, marks: body.status === 'present' ? body.marks : null };
  const before = { status: row.status, marks: row.marks ?? null };
  if (before.status === after.status && before.marks === after.marks) throw AppError.conflict('The correction does not change anything.', 'NO_CHANGE');
  const corr = await ExamResultCorrection.create({ schoolId, resultId: result._id, examId: result.examId, studentId: result.studentId, subjectId: body.subjectId, before, after, reason: body.reason, requestedBy: actorId });
  const settings = await SchoolSettings.findOne({ schoolId }).lean();
  const needsApproval = settings?.approvals?.resultCorrection?.required ?? true;
  await recordAudit(ctx, { schoolId, actorId, action: 'results.correction_request', resourceType: 'exam_result', resourceId: id, reason: body.reason, changes: { correctionId: String(corr._id), needsApproval } });
  if (needsApproval) return { data: { correction: corr.toObject(), applied: false } };
  const next = await applyCorrection(schoolId, actorId, result, corr, ctx);
  return { data: { correction: { ...corr.toObject(), status: 'applied' }, applied: true, result: next.toObject() } };
}

export async function decideCorrection(schoolId, grants, actorId, id, correctionId, decision, note, ctx) {
  const result = await loadResult(schoolId, grants, id);
  const corr = await ExamResultCorrection.findOne({ _id: correctionId, schoolId, resultId: result._id, status: 'pending' });
  if (!corr) throw AppError.notFound('Pending correction not found.');
  if (String(corr.requestedBy) === String(actorId)) throw AppError.forbidden('A correction must be decided by someone other than the requester.', 'SEPARATION_OF_DUTIES');
  if (decision === 'reject') {
    const r = await ExamResultCorrection.findOneAndUpdate({ _id: corr._id, status: 'pending' }, { $set: { status: 'rejected', decidedBy: actorId, decidedAt: new Date(), decisionNote: note } }, { new: true });
    if (!r) throw AppError.conflict('The correction was already decided.', 'VERSION_CONFLICT');
    await recordAudit(ctx, { schoolId, actorId, action: 'results.correction_reject', resourceType: 'exam_result', resourceId: id, reason: note });
    return { data: { correction: r.toObject() } };
  }
  const claimed = await ExamResultCorrection.findOneAndUpdate({ _id: corr._id, status: 'pending' }, { $set: { decidedBy: actorId, decidedAt: new Date(), decisionNote: note } }, { new: true });
  if (!claimed) throw AppError.conflict('The correction was already decided.', 'VERSION_CONFLICT');
  const next = await applyCorrection(schoolId, actorId, result, claimed, ctx);
  return { data: { correction: { ...claimed.toObject(), status: 'applied' }, result: next.toObject() } };
}

export async function resultHistory(schoolId, grants, id) {
  const result = await loadResult(schoolId, grants, id);
  const [versions, corrections] = await Promise.all([ExamResultVersion.find({ schoolId, resultId: result._id }).sort({ version: -1 }).lean(), ExamResultCorrection.find({ schoolId, resultId: result._id }).sort({ createdAt: -1 }).lean()]);
  return { data: { currentVersion: result.version, versions, corrections } };
}
