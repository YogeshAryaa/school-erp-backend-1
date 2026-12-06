import mongoose from 'mongoose';
import { AppError } from '../../shared/errors/AppError.js';
import { AttendanceSession, AttendanceRecord } from '../attendance/model.js';
import { Student } from '../students/model.js';
import { SchoolClass } from '../classes/model.js';
import { Section } from '../sections/model.js';
import { Subject } from '../subjects/model.js';
import { Exam, ExamResult } from '../examinations/model.js';
import { schoolWide } from '../exports/rules.js';
import { attendanceFigures, sumFigures, belowThreshold, analyseResults, analyseSubjects } from './rules.js';

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const ymd = (d) => d.toISOString().slice(0, 10);
/** These reports cover many classes at once, so each needs school-wide read access to the underlying data: a report can never widen someone's view. */
const need = (access, code) => { if (!schoolWide(access.grants, code)) throw AppError.forbidden(`This report needs school-wide access (${code}).`); };
const COUNT = (status) => ({ $sum: { $cond: [{ $eq: ['$status', status] }, 1, 0] } });
const GROUP = { present: COUNT('present'), late: COUNT('late'), absent: COUNT('absent'), excused: COUNT('excused'), onLeave: COUNT('on_leave') };

/** Only submitted or locked sessions count: drafts never affect a percentage. */
async function finalSessions(schoolId, from, to, sectionIds) {
  return AttendanceSession.find({ schoolId, status: { $in: ['submitted', 'locked'] }, date: { $gte: from, $lte: to }, ...(sectionIds && { sectionId: { $in: sectionIds } }) }).select('_id sectionId classId').lean();
}

/** Attendance by class and section over a date range, plus a school total. */
export async function attendanceSummary(schoolId, access, { from, to, classId }) {
  need(access, 'attendance.read'); const sid = oid(schoolId);
  const sections = await Section.find({ schoolId, ...(classId && { classId }) }).select('name classId').lean();
  const sessions = await finalSessions(schoolId, from, to, sections.map((s) => s._id));
  const rows = sessions.length ? await AttendanceRecord.aggregate([{ $match: { schoolId: sid, sessionId: { $in: sessions.map((s) => s._id) } } }, { $group: { _id: '$sectionId', ...GROUP } }]) : [];
  const classes = await SchoolClass.find({ schoolId }).select('name gradeLevel').lean();
  const sessionCount = new Map(); for (const s of sessions) sessionCount.set(String(s.sectionId), (sessionCount.get(String(s.sectionId)) ?? 0) + 1);
  const figures = new Map(rows.map((r) => [String(r._id), attendanceFigures(r)]));
  const bySection = sections.map((s) => ({ classId: s.classId, sectionId: s._id, section: s.name, sessions: sessionCount.get(String(s._id)) ?? 0, ...(figures.get(String(s._id)) ?? attendanceFigures()) }));
  const byClass = classes.filter((c) => bySection.some((s) => String(s.classId) === String(c._id))).sort((a, b) => a.gradeLevel - b.gradeLevel).map((c) => {
    const own = bySection.filter((s) => String(s.classId) === String(c._id));
    return { classId: c._id, className: c.name, sessions: own.reduce((n, s) => n + s.sessions, 0), ...sumFigures(own), sections: own.sort((a, b) => a.section.localeCompare(b.section)) };
  });
  return { data: { from: ymd(from), to: ymd(to), school: sumFigures(bySection), classes: byClass } };
}

/** Students below an attendance threshold, lowest first. Students with fewer than minDays counted days are not flagged. */
export async function lowAttendance(schoolId, access, { from, to, classId, sectionId, threshold, minDays }) {
  need(access, 'attendance.read'); need(access, 'students.read'); const sid = oid(schoolId);
  const sections = sectionId ? await Section.find({ _id: sectionId, schoolId }).select('classId').lean() : classId ? await Section.find({ schoolId, classId }).select('classId').lean() : null;
  if (sectionId && !sections.length) throw AppError.notFound('Section not found.');
  const sessions = await finalSessions(schoolId, from, to, sections?.map((s) => s._id));
  const rows = sessions.length ? await AttendanceRecord.aggregate([{ $match: { schoolId: sid, sessionId: { $in: sessions.map((s) => s._id) } } }, { $group: { _id: '$studentId', ...GROUP } }]) : [];
  const students = await Student.find({ schoolId, _id: { $in: rows.map((r) => r._id) } }).select('firstName lastName admissionNumber').lean();
  const names = new Map(students.map((s) => [String(s._id), s]));
  const per = rows.map((r) => { const st = names.get(String(r._id)); return { studentId: r._id, name: st ? `${st.firstName} ${st.lastName}` : null, admissionNumber: st?.admissionNumber, ...attendanceFigures(r) }; });
  const flagged = belowThreshold(per, threshold, minDays);
  return { data: { from: ymd(from), to: ymd(to), threshold, minDays, sessions: sessions.length, studentsChecked: per.length, flagged: flagged.length, students: flagged.slice(0, 500), truncated: flagged.length > 500 } };
}

async function publishedExam(schoolId, examId) {
  const exam = await Exam.findOne({ _id: examId, schoolId }).select('name type status academicSessionId classIds startDate endDate').lean();
  if (!exam) throw AppError.notFound('Exam not found.');
  if (exam.status !== 'results_published') throw AppError.conflict('Results for this exam have not been published, so there is nothing to analyse yet.', 'INVALID_STATE_TRANSITION');
  return exam;
}

/** Exam analysis from PUBLISHED results only: overall, per class, per section and per subject. No ranking of individual students. */
export async function examAnalysis(schoolId, access, examId) {
  need(access, 'results.read'); const exam = await publishedExam(schoolId, examId);
  const results = await ExamResult.find({ schoolId, examId }).select('classId sectionId resultStatus percentage grade subjects').lean();
  const [classes, sections, subjects] = await Promise.all([SchoolClass.find({ schoolId, _id: { $in: exam.classIds } }).select('name gradeLevel').lean(), Section.find({ schoolId, _id: { $in: [...new Set(results.map((r) => String(r.sectionId)))] } }).select('name').lean(), Subject.find({ schoolId }).select('name').lean()]);
  const subjectName = new Map(subjects.map((s) => [String(s._id), s.name]));
  const group = (key) => { const m = new Map(); for (const r of results) { const k = String(r[key]); (m.get(k) ?? m.set(k, []).get(k)).push(r); } return m; };
  const byClass = group('classId'); const bySection = group('sectionId');
  return { data: { exam: { id: exam._id, name: exam.name, type: exam.type }, overall: { ...analyseResults(results), subjects: analyseSubjects(results).map((s) => ({ ...s, subject: subjectName.get(String(s.subjectId)) ?? null })) },
    classes: classes.sort((a, b) => a.gradeLevel - b.gradeLevel).map((c) => ({ classId: c._id, className: c.name, ...analyseResults(byClass.get(String(c._id)) ?? []), subjects: analyseSubjects(byClass.get(String(c._id)) ?? []).map((s) => ({ ...s, subject: subjectName.get(String(s.subjectId)) ?? null })) })),
    sections: sections.sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({ sectionId: s._id, section: s.name, ...analyseResults(bySection.get(String(s._id)) ?? []) })) } };
}
