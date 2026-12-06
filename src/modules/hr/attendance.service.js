import mongoose from 'mongoose';
import { AppError } from '../../shared/errors/AppError.js';
import { listScoped } from '../../shared/database/scoped.js';
import { localDateString, toUtcMidnight } from '../../shared/utils/dates.js';
import { recordAudit } from '../audit/service.js';
import { hasPermission } from '../permissions/service.js';
import { School } from '../schools/model.js';
import { Staff } from '../staff/model.js';
import { statusAllowsAccess } from '../staff/rules.js';
import { Shift, DutyRoster, StaffAttendance, StaffAttendanceCorrection, LeaveRequest } from './model.js';
import { hrContext, ymd } from './context.js';
import { addDaysYmd, deriveAttendance, pickShift, shiftWindow, timeProblem } from './rules.js';
import { assertStaffVisible, requireOwnStaff, visibleStaffIds } from './access.js';

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const emptyPage = { page: 1, limit: 0, total: 0, totalPages: 0 };
const BACKDATE_LIMIT_MS = 48 * 3600000;

/** Who is being recorded and by whom. Self: server time only. Someone else: needs hr.attendance.mark_others, scope, and may supply a time. */
async function resolveTarget({ schoolId, grants, access, actorId, body }) {
  const me = await requireOwnStaff(schoolId, actorId);
  if (!body.staffId || String(body.staffId) === String(me._id)) {
    if (body.at) throw AppError.validation([{ location: 'body', path: 'at', message: 'Only HR can record a different time' }]);
    return { staff: me, source: 'self', now: new Date() };
  }
  if (!hasPermission(access.grants, 'hr.attendance.mark_others')) throw AppError.forbidden('You can only record your own attendance.');
  const staff = await assertStaffVisible(schoolId, grants, body.staffId);
  const now = new Date(); const at = body.at ?? now;
  if (at > now || now - at > BACKDATE_LIMIT_MS) throw AppError.validation([{ location: 'body', path: 'at', message: 'The time must be in the past, within the last 48 hours' }]);
  return { staff, source: 'hr', now: at };
}
const assertActive = (staff) => { if (!statusAllowsAccess(staff.status)) throw AppError.conflict('Attendance cannot be recorded for staff who are suspended or have left.', 'INVALID_STATE_TRANSITION'); };

async function candidatesFor(schoolId, staffId, now, ctx) {
  const today = localDateString(now, ctx.tz);
  const rosters = await DutyRoster.find({ schoolId, staffId, active: true, status: 'scheduled', workDate: { $in: [toUtcMidnight(today), toUtcMidnight(addDaysYmd(today, -1)), toUtcMidnight(addDaysYmd(today, 1))] } }).lean();
  const shifts = new Map((await Shift.find({ schoolId, _id: { $in: rosters.map((r) => r.shiftId) } }).lean()).map((s) => [String(s._id), s]));
  return rosters.filter((r) => shifts.has(String(r.shiftId))).map((r) => ({ rosterId: r._id, shiftId: r.shiftId, workDate: r.workDate, ...shiftWindow(ymd(r.workDate), shifts.get(String(r.shiftId)), ctx.tz) }));
}

export async function checkIn(schoolId, grants, access, actorId, body, ctx) {
  const { staff, source, now } = await resolveTarget({ schoolId, grants, access, actorId, body });
  assertActive(staff);
  if (await StaffAttendance.exists({ schoolId, staffId: staff._id, checkInAt: { $ne: null }, checkOutAt: null })) throw AppError.conflict('Already checked in. Check out first.', 'ALREADY_CHECKED_IN');
  const hr = await hrContext(schoolId);
  const picked = pickShift(await candidatesFor(schoolId, staff._id, now, hr), now, hr.policy.checkInOpensBeforeMinutes ?? 120);
  const problem = timeProblem({ checkInAt: now, now: new Date() }); if (problem) throw AppError.validation([{ location: 'body', path: 'at', message: problem }]);
  const d = deriveAttendance({ window: picked, checkInAt: now, checkOutAt: null, policy: hr.policy });
  const workDate = picked ? picked.workDate : toUtcMidnight(localDateString(now, hr.tz));
  let rec;
  try { rec = await StaffAttendance.create({ schoolId, staffId: staff._id, rosterId: picked?.rosterId ?? null, shiftId: picked?.shiftId ?? null, shiftKey: picked ? String(picked.shiftId) : 'none', workDate, checkInAt: now, status: d.status, lateMinutes: d.lateMinutes, unscheduled: !picked, source, recordedBy: actorId }); }
  catch (err) { if (err.code === 11000) throw AppError.conflict('An attendance record already exists for this shift. Ask HR to correct it.', 'ALREADY_CHECKED_IN'); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'staff_attendance.check_in', resourceType: 'staff_attendance', resourceId: rec._id, changes: { staffId: String(staff._id), source, late: d.lateMinutes, unscheduled: !picked } });
  return { data: { attendance: rec.toObject() } };
}

export async function checkOut(schoolId, grants, access, actorId, body, ctx) {
  const { staff, source, now } = await resolveTarget({ schoolId, grants, access, actorId, body });
  const open = await StaffAttendance.findOne({ schoolId, staffId: staff._id, checkInAt: { $ne: null }, checkOutAt: null }).sort({ checkInAt: -1 });
  if (!open) throw AppError.conflict('You are not checked in.', 'NOT_CHECKED_IN');
  const problem = timeProblem({ checkInAt: open.checkInAt, checkOutAt: now, now: new Date() });
  if (problem) throw AppError.conflict(`${problem}. Ask HR to correct the record.`, 'INVALID_CHECKOUT');
  const hr = await hrContext(schoolId);
  const shift = open.shiftId ? await Shift.findOne({ _id: open.shiftId, schoolId }).lean() : null;
  const d = deriveAttendance({ window: shift ? shiftWindow(ymd(open.workDate), shift, hr.tz) : null, checkInAt: open.checkInAt, checkOutAt: now, policy: hr.policy });
  const done = await StaffAttendance.findOneAndUpdate({ _id: open._id, checkOutAt: null }, { $set: { checkOutAt: now, status: d.status, lateMinutes: d.lateMinutes, earlyDepartureMinutes: d.earlyDepartureMinutes, workedMinutes: d.workedMinutes, overtimeMinutes: d.overtimeMinutes } }, { new: true });
  if (!done) throw AppError.conflict('Already checked out.', 'NOT_CHECKED_IN');
  await recordAudit(ctx, { schoolId, actorId, action: 'staff_attendance.check_out', resourceType: 'staff_attendance', resourceId: open._id, changes: { staffId: String(staff._id), source, worked: d.workedMinutes } });
  return { data: { attendance: done.toObject() } };
}

const dateRange = (q) => ({ ...((q.from || q.to) && { workDate: { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: q.to }) } }) });
export async function listAttendance(schoolId, grants, query) {
  const ids = await visibleStaffIds(schoolId, grants);
  if (ids && !ids.length) return { data: { attendance: [] }, meta: emptyPage };
  const extra = { ...dateRange(query), ...(ids && { staffId: { $in: ids } }) };
  const { items, meta } = await listScoped(StaffAttendance, schoolId, query, { filterFields: ['staffId', 'status'], sortFields: ['workDate', 'createdAt'], defaultSort: '-workDate', extra });
  return { data: { attendance: items }, meta };
}
export async function myAttendance(schoolId, actorId, query) {
  const me = await requireOwnStaff(schoolId, actorId, '_id');
  const rows = await StaffAttendance.find({ schoolId, staffId: me._id, ...dateRange(query) }).sort({ workDate: -1 }).limit(100).lean();
  const open = rows.find((r) => r.checkInAt && !r.checkOutAt) ?? null;
  return { data: { attendance: rows, currentlyCheckedIn: Boolean(open) } };
}

const snap = (r) => ({ checkInAt: r.checkInAt ?? null, checkOutAt: r.checkOutAt ?? null, status: r.status, lateMinutes: r.lateMinutes ?? 0, workedMinutes: r.workedMinutes ?? null, overtimeMinutes: r.overtimeMinutes ?? 0 });

/** Corrections keep who/when/why and before/after. Nobody corrects their own record; payroll-locked records are frozen. */
export async function correct(schoolId, grants, actorId, id, body, ctx) {
  const rec = await StaffAttendance.findOne({ _id: id, schoolId });
  if (!rec) throw AppError.notFound('Attendance record not found.');
  const staff = await assertStaffVisible(schoolId, grants, rec.staffId);
  if (staff.userId && String(staff.userId) === String(actorId)) throw AppError.forbidden('You cannot correct your own attendance.');
  if (rec.lockedForPayroll) throw AppError.conflict('This record belongs to a payroll run and can no longer be corrected.', 'PAYROLL_LOCKED');
  const ci = body.checkInAt ?? rec.checkInAt; const co = body.checkOutAt ?? rec.checkOutAt;
  if (ci) { const problem = timeProblem({ checkInAt: ci, checkOutAt: co ?? null, now: new Date() }); if (problem) throw AppError.validation([{ location: 'body', path: 'checkOutAt', message: problem }]); }
  const hr = await hrContext(schoolId);
  const shift = rec.shiftId ? await Shift.findOne({ _id: rec.shiftId, schoolId }).lean() : null;
  const d = ci ? deriveAttendance({ window: shift ? shiftWindow(ymd(rec.workDate), shift, hr.tz) : null, checkInAt: ci, checkOutAt: co ?? null, policy: hr.policy }) : { status: rec.status, lateMinutes: 0, earlyDepartureMinutes: 0, workedMinutes: null, overtimeMinutes: 0 };
  const status = body.status ?? (body.checkInAt || body.checkOutAt ? d.status : rec.status);
  const zero = ['absent', 'on_leave'].includes(status);
  const after = { checkInAt: ci ?? null, checkOutAt: co ?? null, status, lateMinutes: zero ? 0 : d.lateMinutes, workedMinutes: zero ? null : d.workedMinutes, overtimeMinutes: zero ? 0 : d.overtimeMinutes };
  const before = snap(rec);
  if (JSON.stringify(before) === JSON.stringify(after)) throw AppError.conflict('The correction does not change anything.', 'NO_CHANGE');
  const updated = await StaffAttendance.findOneAndUpdate({ _id: id, schoolId, correctionCount: rec.correctionCount, lockedForPayroll: false },
    { $set: { ...after, earlyDepartureMinutes: zero ? 0 : d.earlyDepartureMinutes, recordedBy: actorId }, $inc: { correctionCount: 1 } }, { new: true });
  if (!updated) throw AppError.conflict('The record changed concurrently. Reload and retry.', 'VERSION_CONFLICT');
  const corr = await StaffAttendanceCorrection.create({ schoolId, attendanceId: id, staffId: rec.staffId, before, after, reason: body.reason, actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'staff_attendance.correct', resourceType: 'staff_attendance', resourceId: id, reason: body.reason, changes: { before, after } });
  return { data: { attendance: updated.toObject(), correction: corr.toObject() } };
}
export async function listCorrections(schoolId, grants, id) {
  const rec = await StaffAttendance.findOne({ _id: id, schoolId }).select('staffId').lean();
  if (!rec) throw AppError.notFound('Attendance record not found.');
  await assertStaffVisible(schoolId, grants, rec.staffId);
  return { data: { corrections: await StaffAttendanceCorrection.find({ schoolId, attendanceId: id }).sort({ createdAt: -1 }).lean() } };
}

/** Monthly roll-up per staff member: the input payroll will consume. */
export async function monthlySummary(schoolId, grants, { month, staffId }) {
  const from = toUtcMidnight(`${month}-01`); const to = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 0));
  let ids = await visibleStaffIds(schoolId, grants);
  if (staffId) { if (ids && !ids.some((x) => String(x) === String(staffId))) throw AppError.notFound('Staff member not found.'); ids = [staffId]; }
  if (ids && !ids.length) return { data: { month, staff: [] } };
  const cond = (st) => ({ $sum: { $cond: [{ $eq: ['$status', st] }, 1, 0] } });
  const rows = await StaffAttendance.aggregate([{ $match: { schoolId: oid(schoolId), workDate: { $gte: from, $lte: to }, ...(ids && { staffId: { $in: ids.map(oid) } }) } },
    { $group: { _id: '$staffId', present: cond('present'), late: cond('late'), halfDay: cond('half_day'), absent: cond('absent'), onLeave: cond('on_leave'), workedMinutes: { $sum: { $ifNull: ['$workedMinutes', 0] } }, overtimeMinutes: { $sum: '$overtimeMinutes' }, lateMinutes: { $sum: '$lateMinutes' } } }]);
  const staff = new Map((await Staff.find({ schoolId, _id: { $in: rows.map((r) => r._id) } }).select('employeeCode firstName lastName').lean()).map((s) => [String(s._id), s]));
  return { data: { month, staff: rows.map((r) => ({ staffId: r._id, employeeCode: staff.get(String(r._id))?.employeeCode, name: staff.get(String(r._id)) ? `${staff.get(String(r._id)).firstName} ${staff.get(String(r._id)).lastName}` : null,
    presentDays: r.present + r.late, lateDays: r.late, halfDays: r.halfDay, absentDays: r.absent, leaveDays: r.onLeave, workedMinutes: r.workedMinutes, lateMinutes: r.lateMinutes, overtimeMinutes: r.overtimeMinutes })).sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')) } };
}

/**
 * Job: for rostered shifts that have ended (plus one hour) with no attendance record, record 'on_leave' (approved leave covers the day)
 * or 'absent'. Covered/cancelled entries are ignored. Idempotent: the unique key makes reruns harmless.
 */
export async function markAbsences(now = new Date()) {
  let marked = 0;
  for (const school of await School.find({ status: 'active' }).select('_id').lean()) {
    const schoolId = school._id; const hr = await hrContext(schoolId);
    const today = localDateString(now, hr.tz);
    const rosters = await DutyRoster.find({ schoolId, active: true, status: 'scheduled', workDate: { $gte: toUtcMidnight(addDaysYmd(today, -2)), $lte: toUtcMidnight(today) } }).limit(5000).lean();
    if (!rosters.length) continue;
    const shifts = new Map((await Shift.find({ schoolId, _id: { $in: rosters.map((r) => r.shiftId) } }).lean()).map((s) => [String(s._id), s]));
    const existing = await StaffAttendance.find({ schoolId, workDate: { $gte: toUtcMidnight(addDaysYmd(today, -2)) }, staffId: { $in: rosters.map((r) => r.staffId) } }).select('staffId workDate shiftKey').lean();
    const have = new Set(existing.map((e) => `${e.staffId}|${ymd(e.workDate)}|${e.shiftKey}`));
    const leaves = await LeaveRequest.find({ schoolId, status: 'approved', staffId: { $in: rosters.map((r) => r.staffId) }, startDate: { $lte: toUtcMidnight(today) }, endDate: { $gte: toUtcMidnight(addDaysYmd(today, -2)) } }).lean();
    for (const r of rosters) {
      const sh = shifts.get(String(r.shiftId)); if (!sh) continue;
      const w = shiftWindow(ymd(r.workDate), sh, hr.tz);
      if (w.end.getTime() + 3600000 > now.getTime() || have.has(`${r.staffId}|${ymd(r.workDate)}|${r.shiftId}`)) continue;
      const onLeave = leaves.some((l) => String(l.staffId) === String(r.staffId) && l.startDate <= r.workDate && r.workDate <= l.endDate);
      try { await StaffAttendance.create({ schoolId, staffId: r.staffId, rosterId: r._id, shiftId: r.shiftId, shiftKey: String(r.shiftId), workDate: r.workDate, status: onLeave ? 'on_leave' : 'absent', source: 'system' }); marked += 1; }
      catch (err) { if (err.code !== 11000) throw err; }
    }
  }
  return { marked };
}
