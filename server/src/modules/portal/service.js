import { AppError } from '../../shared/errors/AppError.js';
import { schoolToday, localDateString, toUtcMidnight } from '../../shared/utils/dates.js';
import { SchoolClass } from '../classes/model.js';
import { Section } from '../sections/model.js';
import { Subject } from '../subjects/model.js';
import { Staff } from '../staff/model.js';
import { Student } from '../students/model.js';
import { Timetable, TimetableEntry, Period } from '../timetable/model.js';
import { Exam, ExamResult } from '../examinations/model.js';
import { PickupAuthorization } from '../students/pickup.model.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { studentAttendance } from '../attendance/service.js';
import { certificatesForStudent, requestCertificate } from '../casework/certificate.service.js';
import { libraryForStudent } from '../library/service.js';
import { TransportRoute, StudentTransportAssignment, TripAssignment, TripPassenger, PassengerEvent } from '../transport/model.js';

const names = async (Model, schoolId, ids, field = 'name') => new Map((await Model.find({ schoolId, _id: { $in: ids.filter(Boolean) } }).select(field).lean()).map((d) => [String(d._id), d]));

/** Minimal child card used in lists. */
export async function childCards(schoolId, links) {
  const students = await Student.find({ schoolId, _id: { $in: links.map((l) => l.studentId) }, status: { $ne: 'archived' } }).select('firstName lastName admissionNumber status current').lean();
  const [classes, sections] = await Promise.all([names(SchoolClass, schoolId, students.map((s) => s.current?.classId)), names(Section, schoolId, students.map((s) => s.current?.sectionId))]);
  const byStudent = new Map(links.map((l) => [String(l.studentId), l]));
  return students.map((s) => { const l = byStudent.get(String(s._id)); return { id: s._id, name: `${s.firstName} ${s.lastName}`, admissionNumber: s.admissionNumber, status: s.status, className: classes.get(String(s.current?.classId))?.name ?? null, sectionName: sections.get(String(s.current?.sectionId))?.name ?? null,
    relationship: l.relationship, canViewFees: l.canViewFees, canViewResults: l.canViewResults }; });
}

/** Permitted profile fields only: no medical data, no internal flags, no contact details of other people. */
export async function profile(schoolId, student) {
  const [card] = await childCards(schoolId, [{ studentId: student._id, relationship: null, canViewFees: false, canViewResults: false }]);
  return { data: { profile: { id: student._id, firstName: student.firstName, lastName: student.lastName, admissionNumber: student.admissionNumber, dateOfBirth: student.dateOfBirth, gender: student.gender, status: student.status, className: card?.className ?? null, sectionName: card?.sectionName ?? null } } };
}

export async function attendance(schoolId, student, { from, to }) {
  const tz = await getSchoolTimezone(schoolId); const today = localDateString(new Date(), tz);
  const end = to ?? toUtcMidnight(today); const start = from ?? toUtcMidnight(`${today.slice(0, 8)}01`);
  if (end < start) throw AppError.validation([{ location: 'query', path: 'to', message: 'to must not be before from' }]);
  if ((end - start) / 86400000 > 366) throw AppError.validation([{ location: 'query', path: 'to', message: 'Range cannot exceed 366 days' }]);
  return studentAttendance(schoolId, student, start, end);
}

export async function results(schoolId, student) {
  const rows = await ExamResult.find({ schoolId, studentId: student._id }).sort({ publishedAt: -1 }).lean(); // only published results are ever stored
  const exams = await names(Exam, schoolId, rows.map((r) => r.examId), 'name type');
  return { data: { results: rows.map((r) => ({ examId: r.examId, examName: exams.get(String(r.examId))?.name ?? null, type: exams.get(String(r.examId))?.type ?? null, percentage: r.percentage, grade: r.grade, resultStatus: r.resultStatus, publishedAt: r.publishedAt })) } };
}
export async function reportCard(schoolId, student, examId) {
  const r = await ExamResult.findOne({ schoolId, studentId: student._id, examId }).lean();
  if (!r) throw AppError.notFound('No published result for this exam.');
  const [exam, subjects] = await Promise.all([Exam.findOne({ _id: examId, schoolId }).select('name type startDate endDate').lean(), names(Subject, schoolId, r.subjects.map((s) => s.subjectId))]);
  return { data: { exam, student: { id: student._id, name: `${student.firstName} ${student.lastName}`, admissionNumber: student.admissionNumber },
    result: { subjects: r.subjects.map((s) => ({ subject: subjects.get(String(s.subjectId))?.name ?? null, maxMarks: s.maxMarks, marks: s.marks, status: s.status, percentage: s.percentage, grade: s.grade, passed: s.passed })),
      totalObtained: r.totalObtained, totalMax: r.totalMax, percentage: r.percentage, grade: r.grade, resultStatus: r.resultStatus, teacherRemark: r.teacherRemark ?? null, principalRemark: r.principalRemark ?? null, publishedAt: r.publishedAt } } };
}

/** The class timetable of the student's CURRENT section, from the published version effective today. */
export async function timetable(schoolId, student) {
  const sectionId = student.current?.sectionId;
  if (!sectionId) return { data: { timetable: null, entries: [] } };
  const today = schoolToday(await getSchoolTimezone(schoolId));
  const tt = await Timetable.findOne({ schoolId, sectionId, status: 'published', effectiveFrom: { $lte: today }, $or: [{ effectiveTo: null }, { effectiveTo: { $gte: today } }] }).lean();
  if (!tt) return { data: { timetable: null, entries: [] } };
  const entries = await TimetableEntry.find({ schoolId, timetableId: tt._id }).lean();
  const [periods, subjects, staff] = await Promise.all([Period.find({ schoolId, _id: { $in: entries.map((e) => e.periodId) } }).lean(), names(Subject, schoolId, entries.map((e) => e.subjectId)), names(Staff, schoolId, entries.map((e) => e.teacherStaffId), 'firstName lastName')]);
  const pById = new Map(periods.map((p) => [String(p._id), p]));
  return { data: { timetable: { effectiveFrom: tt.effectiveFrom, version: tt.version }, entries: entries.map((e) => ({ dayOfWeek: e.dayOfWeek, period: { name: pById.get(String(e.periodId))?.name, order: pById.get(String(e.periodId))?.order, startTime: pById.get(String(e.periodId))?.startTime, endTime: pById.get(String(e.periodId))?.endTime },
    subject: subjects.get(String(e.subjectId))?.name ?? null, teacher: staff.get(String(e.teacherStaffId)) ? `${staff.get(String(e.teacherStaffId)).firstName} ${staff.get(String(e.teacherStaffId)).lastName}` : null }))
      .sort((a, b) => a.dayOfWeek - b.dayOfWeek || (a.period.order ?? 0) - (b.period.order ?? 0)) } };
}

export async function pickups(schoolId, student) {
  const rows = await PickupAuthorization.find({ schoolId, studentId: student._id, active: true }).sort({ createdAt: 1 }).lean();
  return { data: { pickupAuthorizations: rows.map((p) => ({ id: p._id, name: p.name, relationship: p.relationship, phone: p.phone, validTo: p.validTo })) } };
}

const CHILD_STATUS = { expected: 'expected', boarded: 'on_the_bus', absent: 'marked_absent', dropped_pending_handover: 'dropped_awaiting_handover', completed: 'arrived', exception: 'needs_attention', resolved: 'resolved' };
/** Parent/student view of transport: the child's own route, stop and today's journey status only. Excludes the vehicle, the crew and every other child. */
export async function transport(schoolId, student) {
  const a = await StudentTransportAssignment.findOne({ schoolId, studentId: student._id, status: 'active' }).lean();
  if (!a) return { data: { assigned: false, today: [] } };
  const routeIds = [a.pickupRouteId, a.dropRouteId].filter(Boolean);
  const routes = new Map((await TransportRoute.find({ schoolId, _id: { $in: routeIds } }).lean()).map((r) => [String(r._id), r]));
  const leg = (routeId, stopId) => { const r = routes.get(String(routeId)); const stop = r?.stops.find((x) => String(x._id) === String(stopId)); return r ? { routeName: r.name, stopName: stop?.name ?? null, startTime: r.startTime, stopOffsetMinutes: stop?.offsetMinutes ?? 0 } : null; };
  const today = schoolToday(await getSchoolTimezone(schoolId));
  const trips = await TripAssignment.find({ schoolId, routeId: { $in: routeIds }, tripDate: today, status: { $ne: 'cancelled' } }).select('status direction plannedStart departedAt completedAt routeId').lean();
  const [pax, events] = await Promise.all([TripPassenger.find({ schoolId, tripId: { $in: trips.map((t) => t._id) }, studentId: student._id }).lean(), PassengerEvent.find({ schoolId, tripId: { $in: trips.map((t) => t._id) }, studentId: student._id }).select('tripId type at').sort({ at: 1 }).lean()]);
  return { data: { assigned: true, pickup: a.pickupRouteId ? leg(a.pickupRouteId, a.pickupStopId) : null, drop: a.dropRouteId ? leg(a.dropRouteId, a.dropStopId) : null,
    today: trips.map((t) => {
      const p = pax.find((x) => String(x.tripId) === String(t._id)); const ev = (type) => events.find((e) => String(e.tripId) === String(t._id) && e.type === type)?.at ?? null;
      return { direction: t.direction, tripStatus: t.status, plannedStart: t.plannedStart, departedAt: t.departedAt ?? null, completedAt: t.completedAt ?? null,
        childStatus: p ? (p.state === 'completed' && ev('handover_confirmed') ? 'handed_over' : CHILD_STATUS[p.state]) : 'not_on_this_trip', boardedAt: ev('boarded'), droppedAt: ev('dropped_off'), handedOverAt: ev('handover_confirmed') };
    }) } };
}

export const library = (schoolId, student) => libraryForStudent(schoolId, student);
export const certificates = (schoolId, student) => certificatesForStudent(schoolId, student._id);
export const requestCert = (schoolId, student, actorId, body, ctx) => requestCertificate(schoolId, actorId, { ...body, studentId: student._id }, ctx);
