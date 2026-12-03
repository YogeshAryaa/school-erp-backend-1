import mongoose from 'mongoose';
import { AppError } from '../../shared/errors/AppError.js';
import { listScoped } from '../../shared/database/scoped.js';
import { localDateString, toUtcMidnight } from '../../shared/utils/dates.js';
import { recordAudit } from '../audit/service.js';
import { requireOpenSession } from '../academicSessions/service.js';
import { Section } from '../sections/model.js';
import { Enrollment } from '../enrollments/model.js';
import { Student } from '../students/model.js';
import { getVisibleStudent } from '../students/access.js';
import { SchoolSettings } from '../schools/settings.model.js';
import { School } from '../schools/model.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { CalendarEvent } from '../calendar/model.js';
import { computeWorkingDays } from '../calendar/rules.js';
import { canAccessSection, resolveSectionScope } from '../academics/teacherScope.js';
import { AttendanceSession, AttendanceRecord, AttendanceCorrection } from './model.js';
import { attendanceSummary, monthKey, sessionDateProblem, unmarked, validateMarks, withinCorrectionWindow } from './rules.js';

const emptyPage = { page: 1, limit: 0, total: 0, totalPages: 0 };
const settingsOf = async (schoolId) => (await SchoolSettings.findOne({ schoolId }).lean()) ?? {};
const windowDays = (s) => s.attendance?.correctionWindowDays ?? 7;
const ymd = (d) => d.toISOString().slice(0, 10);

async function loadSession(schoolId, grants, id) {
  const s = await AttendanceSession.findOne({ _id: id, schoolId });
  if (!s) throw AppError.notFound('Attendance session not found.');
  const scope = await resolveSectionScope(schoolId, grants);
  if (!canAccessSection(scope, { _id: s.sectionId, classId: s.classId })) throw AppError.notFound('Attendance session not found.'); // out of scope == missing
  return s;
}
const rosterOf = async (schoolId, sectionId) => (await Enrollment.find({ schoolId, sectionId, status: 'active' }).select('studentId rollNumber').lean());

export async function listSessions(schoolId, grants, query) {
  const scope = await resolveSectionScope(schoolId, grants);
  if (scope.mode === 'none') return { data: { sessions: [] }, meta: emptyPage };
  const extra = {};
  if (scope.mode === 'limited') extra.$and = [{ $or: [{ sectionId: { $in: scope.sectionIds } }, { classId: { $in: scope.classIds } }] }];
  if (query.from || query.to) extra.date = { ...(query.from && { $gte: query.from }), ...(query.to && { $lte: query.to }) };
  const { items, meta } = await listScoped(AttendanceSession, schoolId, query, { filterFields: ['sectionId', 'status'], sortFields: ['date', 'createdAt'], defaultSort: '-date', extra });
  return { data: { sessions: items }, meta };
}

/** Create-or-get the daily session for a section (idempotent). The date defaults to today in the SCHOOL's timezone. */
export async function openSession(schoolId, grants, actorId, { sectionId, date }, ctx) {
  const section = await Section.findOne({ _id: sectionId, schoolId, status: 'active' }).lean();
  const scope = await resolveSectionScope(schoolId, grants);
  if (!section || !canAccessSection(scope, section)) throw AppError.notFound('Section not found.');
  const academic = await requireOpenSession(schoolId, section.academicSessionId);
  const [tz, settings] = await Promise.all([getSchoolTimezone(schoolId), settingsOf(schoolId)]);
  const today = localDateString(new Date(), tz);
  const day = date ?? toUtcMidnight(today);
  const problem = sessionDateProblem(ymd(day), today, windowDays(settings));
  if (problem) throw AppError.conflict(problem.message, problem.code);
  if (day < academic.startDate || day > academic.endDate) throw AppError.conflict('Date is outside the academic session.', 'DATE_OUT_OF_SESSION');
  const events = await CalendarEvent.find({ schoolId, academicSessionId: academic._id, status: 'active', startDate: { $lte: day }, endDate: { $gte: day } }).lean();
  if (!computeWorkingDays({ from: day, to: day, weeklyOffDays: settings.calendar?.weeklyOffDays ?? [0], events }).length) throw AppError.conflict('That date is not a working day.', 'NOT_A_WORKING_DAY');
  const filter = { schoolId, sectionId: section._id, date: day };
  const existing = await AttendanceSession.findOne(filter);
  if (existing) return { data: { session: existing.toObject(), created: false } };
  try {
    const created = await AttendanceSession.create({ ...filter, academicSessionId: section.academicSessionId, classId: section.classId });
    await recordAudit(ctx, { schoolId, actorId, action: 'attendance.session_open', resourceType: 'attendance_session', resourceId: created._id, changes: { sectionId: String(section._id), date: ymd(day) } });
    return { data: { session: created.toObject(), created: true } };
  } catch (err) {
    if (err.code === 11000) return { data: { session: (await AttendanceSession.findOne(filter)).toObject(), created: false } }; // concurrent open
    throw err;
  }
}

export async function getSession(schoolId, grants, id) {
  const s = await loadSession(schoolId, grants, id);
  const records = await AttendanceRecord.find({ schoolId, sessionId: s._id }).lean();
  const byStudent = new Map(records.map((r) => [String(r.studentId), r]));
  const enrollments = s.status === 'draft' ? await rosterOf(schoolId, s.sectionId) : records.map((r) => ({ studentId: r.studentId }));
  const students = await Student.find({ schoolId, _id: { $in: enrollments.map((e) => e.studentId) } }).select('firstName lastName admissionNumber').sort({ firstName: 1 }).lean();
  const rolls = new Map(enrollments.map((e) => [String(e.studentId), e.rollNumber ?? null]));
  const roster = students.map((st) => ({ studentId: st._id, name: `${st.firstName} ${st.lastName}`, admissionNumber: st.admissionNumber, rollNumber: rolls.get(String(st._id)), record: byStudent.get(String(st._id)) ?? null }));
  return { data: { session: s.toObject(), roster } };
}

export async function markRecords(schoolId, grants, actorId, id, { records }, ctx) {
  const s = await loadSession(schoolId, grants, id);
  if (s.status !== 'draft') throw AppError.conflict('Only draft sessions accept bulk marking. Use a correction for submitted sessions.', 'SESSION_NOT_EDITABLE');
  const roster = await rosterOf(schoolId, s.sectionId);
  const enrollmentByStudent = new Map(roster.map((e) => [String(e.studentId), e._id]));
  const problems = validateMarks(records, new Set(enrollmentByStudent.keys()));
  if (problems.length) throw AppError.validation(problems.map((p) => ({ location: 'body', path: `records.${p.index}.${p.path}`, message: p.message })));
  await AttendanceRecord.bulkWrite(records.map((r) => ({ updateOne: {
    filter: { sessionId: s._id, studentId: r.studentId },
    update: { $set: { schoolId, sectionId: s.sectionId, date: s.date, enrollmentId: enrollmentByStudent.get(String(r.studentId)), status: r.status, arrivalTime: r.arrivalTime, remarks: r.remarks, markedBy: actorId } },
    upsert: true } })));
  await recordAudit(ctx, { schoolId, actorId, action: 'attendance.mark', resourceType: 'attendance_session', resourceId: id, changes: { records: records.length } });
  return { data: { saved: records.length } };
}

async function recomputeSummary(schoolId, sessionId) {
  const recs = await AttendanceRecord.find({ schoolId, sessionId }).select('status').lean();
  const { total, present, late, absent, excused, onLeave } = attendanceSummary(recs);
  await AttendanceSession.updateOne({ _id: sessionId, schoolId }, { $set: { summary: { total, present, late, absent, excused, onLeave } } });
}

/** draft -> submitted. Every rostered student must be marked; the atomic status claim stops double submission. */
export async function submit(schoolId, grants, actorId, id, ctx) {
  const s = await loadSession(schoolId, grants, id);
  if (s.status !== 'draft') throw AppError.conflict('This session has already been submitted.', 'ALREADY_SUBMITTED');
  const [roster, marked] = await Promise.all([rosterOf(schoolId, s.sectionId), AttendanceRecord.find({ schoolId, sessionId: s._id }).select('studentId').lean()]);
  const missing = unmarked(new Set(roster.map((e) => String(e.studentId))), new Set(marked.map((r) => String(r.studentId))));
  if (missing.length) { const e = AppError.conflict(`${missing.length} student(s) are not marked.`, 'UNMARKED_STUDENTS'); e.details = missing.map((studentId) => ({ path: 'studentId', message: studentId })); throw e; }
  const claimed = await AttendanceSession.findOneAndUpdate({ _id: id, schoolId, status: 'draft' }, { $set: { status: 'submitted', submittedBy: actorId, submittedAt: new Date() } }, { new: true });
  if (!claimed) throw AppError.conflict('This session has already been submitted.', 'ALREADY_SUBMITTED');
  await recomputeSummary(schoolId, s._id);
  await recordAudit(ctx, { schoolId, actorId, action: 'attendance.submit', resourceType: 'attendance_session', resourceId: id });
  return { data: { session: (await AttendanceSession.findById(id)).toObject() } };
}

export async function lock(schoolId, grants, actorId, id, ctx) {
  await loadSession(schoolId, grants, id);
  const locked = await AttendanceSession.findOneAndUpdate({ _id: id, schoolId, status: 'submitted' }, { $set: { status: 'locked', lockedBy: actorId, lockedAt: new Date(), lockReason: 'manual' } }, { new: true });
  if (!locked) throw AppError.conflict('Only submitted sessions can be locked.', 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: 'attendance.lock', resourceType: 'attendance_session', resourceId: id });
  return { data: { session: locked.toObject() } };
}

/** Cron entry point: locks submitted sessions older than the school's autoLockAfterHours. Idempotent. */
export async function lockExpiredSessions(now = new Date()) {
  let locked = 0;
  for (const school of await School.find({ status: 'active' }).select('_id').lean()) {
    const hours = (await settingsOf(school._id)).attendance?.autoLockAfterHours ?? 24;
    const r = await AttendanceSession.updateMany({ schoolId: school._id, status: 'submitted', submittedAt: { $lte: new Date(now.getTime() - hours * 3600000) } }, { $set: { status: 'locked', lockedAt: now, lockReason: 'auto' } });
    locked += r.modifiedCount;
  }
  return locked;
}

const snap = (r) => ({ status: r.status, arrivalTime: r.arrivalTime ?? null, remarks: r.remarks ?? null });

/** Corrections keep who/when/why and before/after, and only apply to submitted or locked sessions inside the window. */
export async function correct(schoolId, grants, actorId, recordId, body, ctx) {
  const rec = await AttendanceRecord.findOne({ _id: recordId, schoolId });
  if (!rec) throw AppError.notFound('Attendance record not found.');
  const session = await loadSession(schoolId, grants, rec.sessionId);
  if (session.status === 'draft') throw AppError.conflict('Draft sessions are edited through bulk marking.', 'SESSION_NOT_SUBMITTED');
  const [tz, settings] = await Promise.all([getSchoolTimezone(schoolId), settingsOf(schoolId)]);
  if (!withinCorrectionWindow(ymd(session.date), localDateString(new Date(), tz), windowDays(settings))) throw AppError.conflict('The correction window for this date has closed.', 'CORRECTION_WINDOW_CLOSED');
  if (body.arrivalTime && !['present', 'late'].includes(body.status)) throw AppError.validation([{ location: 'body', path: 'arrivalTime', message: 'Arrival time only applies to present or late' }]);
  const before = snap(rec); const after = { status: body.status, arrivalTime: body.arrivalTime ?? null, remarks: body.remarks ?? null };
  if (JSON.stringify(before) === JSON.stringify(after)) throw AppError.conflict('The correction does not change anything.', 'NO_CHANGE');
  const updated = await AttendanceRecord.findOneAndUpdate({ _id: recordId, schoolId, status: rec.status }, { $set: { ...after, markedBy: actorId } }, { new: true }); // guards concurrent corrections
  if (!updated) throw AppError.conflict('The record changed concurrently. Reload and retry.', 'VERSION_CONFLICT');
  const corr = await AttendanceCorrection.create({ schoolId, recordId, sessionId: rec.sessionId, studentId: rec.studentId, before, after, reason: body.reason, actorId });
  await recomputeSummary(schoolId, rec.sessionId);
  await recordAudit(ctx, { schoolId, actorId, action: 'attendance.correct', resourceType: 'attendance_record', resourceId: recordId, reason: body.reason, changes: { before, after } });
  return { data: { record: updated.toObject(), correction: corr.toObject() } };
}

export async function listCorrections(schoolId, grants, recordId) {
  const rec = await AttendanceRecord.findOne({ _id: recordId, schoolId }).select('sessionId').lean();
  if (!rec) throw AppError.notFound('Attendance record not found.');
  await loadSession(schoolId, grants, rec.sessionId);
  return { data: { corrections: await AttendanceCorrection.find({ schoolId, recordId }).sort({ createdAt: -1 }).lean() } };
}

const finalizedSessionIds = (schoolId, filter) => AttendanceSession.find({ schoolId, status: { $in: ['submitted', 'locked'] }, ...filter }).select('_id').lean().then((r) => r.map((x) => x._id));

/** One student's attendance over a range (submitted/locked sessions only). The caller has already authorised access to this student. */
export async function studentAttendance(schoolId, student, from, to) {
  const recs = await AttendanceRecord.find({ schoolId, studentId: student._id, date: { $gte: from, $lte: to } }).select('sessionId status date').lean();
  const final = new Set((await finalizedSessionIds(schoolId, { _id: { $in: [...new Set(recs.map((r) => r.sessionId))] } })).map(String));
  const rows = recs.filter((r) => final.has(String(r.sessionId)));
  const months = {};
  for (const r of rows) (months[monthKey(r.date)] ??= []).push(r);
  return { data: { student: { id: student._id, name: `${student.firstName} ${student.lastName}`, admissionNumber: student.admissionNumber }, from: ymd(from), to: ymd(to), summary: attendanceSummary(rows),
    months: Object.entries(months).sort(([a], [b]) => a.localeCompare(b)).map(([month, rs]) => ({ month, ...attendanceSummary(rs) })) } };
}

/** Reports only count submitted/locked sessions; drafts never affect percentages. */
export async function report(schoolId, grants, { studentId, sectionId, from, to }) {
  if (studentId) {
    const student = await getVisibleStudent(schoolId, grants, studentId, '_id firstName lastName admissionNumber');
    return studentAttendance(schoolId, student, from, to);
  }
  const section = await Section.findOne({ _id: sectionId, schoolId }).lean();
  const scope = await resolveSectionScope(schoolId, grants);
  if (!section || !canAccessSection(scope, section)) throw AppError.notFound('Section not found.');
  const sessionIds = await finalizedSessionIds(schoolId, { sectionId: section._id, date: { $gte: from, $lte: to } });
  const rows = await AttendanceRecord.aggregate([{ $match: { schoolId: new mongoose.Types.ObjectId(schoolId), sessionId: { $in: sessionIds } } },
    { $group: { _id: '$studentId', present: { $sum: { $cond: [{ $eq: ['$status', 'present'] }, 1, 0] } }, late: { $sum: { $cond: [{ $eq: ['$status', 'late'] }, 1, 0] } }, absent: { $sum: { $cond: [{ $eq: ['$status', 'absent'] }, 1, 0] } }, excused: { $sum: { $cond: [{ $eq: ['$status', 'excused'] }, 1, 0] } }, onLeave: { $sum: { $cond: [{ $eq: ['$status', 'on_leave'] }, 1, 0] } } } }]);
  const students = await Student.find({ schoolId, _id: { $in: rows.map((r) => r._id) } }).select('firstName lastName admissionNumber').lean();
  const names = new Map(students.map((s) => [String(s._id), s]));
  const per = rows.map((r) => {
    const counted = r.present + r.late + r.absent; const st = names.get(String(r._id));
    return { studentId: r._id, name: st ? `${st.firstName} ${st.lastName}` : null, admissionNumber: st?.admissionNumber, present: r.present, late: r.late, absent: r.absent, excused: r.excused, onLeave: r.onLeave, countedDays: counted, percentage: counted ? Math.round(((r.present + r.late) / counted) * 10000) / 100 : null };
  }).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
  return { data: { sectionId, from: ymd(from), to: ymd(to), sessions: sessionIds.length, students: per } };
}
