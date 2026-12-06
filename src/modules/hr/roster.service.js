import { AppError } from '../../shared/errors/AppError.js';
import { listScoped } from '../../shared/database/scoped.js';
import { toUtcMidnight } from '../../shared/utils/dates.js';
import { recordAudit } from '../audit/service.js';
import { Staff } from '../staff/model.js';
import { Location } from '../locations/model.js';
import { Shift, DutyRoster, StaffAttendance, LeaveRequest } from './model.js';
import { hrContext, workingDays, ymd } from './context.js';
import { addDaysYmd, shiftWindow, windowsOverlap } from './rules.js';
import { staffVisibility, visibleStaffIds, requireOwnStaff } from './access.js';
import { notifyUsers, dbReady } from '../notifications/service.js';

const emptyPage = { page: 1, limit: 0, total: 0, totalPages: 0 };
const MAX_ROWS = 5000;

/**
 * Creates roster entries for several staff over a date range. Existing identical entries are skipped, entries whose shift would
 * overlap another of the SAME person (including across midnight) or fall on approved leave are reported, never created.
 */
export async function createRosters(schoolId, grants, actorId, { staffIds, shiftId, from, to, skipNonWorkingDays, locationId }, ctx) {
  const shift = await Shift.findOne({ _id: shiftId, schoolId, status: 'active' }).lean();
  if (!shift) throw AppError.validation([{ location: 'body', path: 'shiftId', message: 'Shift does not exist in this school' }]);
  if (locationId && !(await Location.exists({ _id: locationId, schoolId, status: 'active' }))) throw AppError.validation([{ location: 'body', path: 'locationId', message: 'Location does not exist in this school' }]);
  const unique = [...new Set(staffIds.map(String))];
  const vis = await staffVisibility(schoolId, grants);
  if (vis.mode === 'none') throw AppError.notFound('Staff member not found.');
  const staff = await Staff.find({ _id: { $in: unique }, schoolId, status: 'active', ...(vis.mode === 'filter' && vis.filter) }).select('_id').lean();
  if (staff.length !== unique.length) throw AppError.validation([{ location: 'body', path: 'staffIds', message: 'One or more staff do not exist, are not active, or are outside your scope' }]);
  const ctxHr = await hrContext(schoolId);
  const dates = skipNonWorkingDays ? await workingDays(schoolId, ctxHr, from, to) : Array.from({ length: Math.round((to - from) / 86400000) + 1 }, (_, i) => addDaysYmd(ymd(from), i));
  if (dates.length * unique.length > MAX_ROWS) throw AppError.validation([{ location: 'body', path: 'staffIds', message: `At most ${MAX_ROWS} roster entries per request` }]);
  const [existing, leaves] = await Promise.all([
    DutyRoster.find({ schoolId, staffId: { $in: unique }, active: true, workDate: { $gte: toUtcMidnight(addDaysYmd(ymd(from), -1)), $lte: toUtcMidnight(addDaysYmd(ymd(to), 1)) } }).lean(),
    LeaveRequest.find({ schoolId, staffId: { $in: unique }, status: 'approved', halfDay: 'none', startDate: { $lte: to }, endDate: { $gte: from } }).lean(),
  ]);
  const shifts = new Map((await Shift.find({ schoolId, _id: { $in: [...new Set(existing.map((e) => String(e.shiftId)))] } }).lean()).map((s) => [String(s._id), s]));
  const windows = new Map(); // staffId -> [{start,end}]
  for (const e of existing) { const sh = shifts.get(String(e.shiftId)); if (sh) windows.set(String(e.staffId), [...(windows.get(String(e.staffId)) ?? []), shiftWindow(ymd(e.workDate), sh, ctxHr.tz)]); }
  const docs = []; const conflicts = []; let skippedLeave = 0;
  for (const s of staff) for (const d of dates) {
    const onLeave = leaves.some((l) => String(l.staffId) === String(s._id) && ymd(l.startDate) <= d && d <= ymd(l.endDate));
    if (onLeave) { skippedLeave += 1; continue; }
    const w = shiftWindow(d, shift, ctxHr.tz); const mine = windows.get(String(s._id)) ?? [];
    const dup = existing.some((e) => String(e.staffId) === String(s._id) && ymd(e.workDate) === d && String(e.shiftId) === String(shiftId));
    if (dup) continue;
    if (mine.some((x) => windowsOverlap(x, w))) { conflicts.push({ staffId: String(s._id), date: d, reason: 'overlaps another shift' }); continue; }
    windows.set(String(s._id), [...mine, w]);
    docs.push({ schoolId, staffId: s._id, shiftId, workDate: toUtcMidnight(d), locationId: locationId ?? null, createdBy: actorId });
  }
  let created = 0;
  if (docs.length) {
    try { created = (await DutyRoster.insertMany(docs, { ordered: false })).length; }
    catch (err) { if (!(err.writeErrors ?? []).every((w) => (w.err?.code ?? w.code) === 11000) && err.code !== 11000) throw err; created = err.insertedDocs?.length ?? err.result?.insertedCount ?? 0; }
  }
  await recordAudit(ctx, { schoolId, actorId, action: 'rosters.create', resourceType: 'duty_roster', changes: { shiftId: String(shiftId), staff: unique.length, created, conflicts: conflicts.length } });
  return { data: { created, alreadyScheduled: staff.length * dates.length - docs.length - conflicts.length - skippedLeave, skippedOnLeave: skippedLeave, conflicts: conflicts.slice(0, 100) } };
}

const rosterFilter = (q) => ({ ...((q.from || q.to) && { workDate: { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: q.to }) } }) });
export async function listRosters(schoolId, grants, query) {
  const ids = await visibleStaffIds(schoolId, grants);
  if (ids && !ids.length) return { data: { rosters: [] }, meta: emptyPage };
  const extra = { ...rosterFilter(query), ...(ids && { staffId: { $in: ids } }) };
  const { items, meta } = await listScoped(DutyRoster, schoolId, query, { filterFields: ['staffId', 'shiftId', 'status'], sortFields: ['workDate', 'createdAt'], defaultSort: 'workDate', extra });
  return { data: { rosters: items }, meta };
}
export async function myRosters(schoolId, actorId, query) {
  const me = await requireOwnStaff(schoolId, actorId, '_id');
  const rows = await DutyRoster.find({ schoolId, staffId: me._id, active: true, ...rosterFilter(query) }).sort({ workDate: 1 }).limit(200).lean();
  return { data: { rosters: rows } };
}

export async function cancelRoster(schoolId, grants, actorId, id, ctx) {
  const r = await DutyRoster.findOne({ _id: id, schoolId, active: true });
  const ids = await visibleStaffIds(schoolId, grants);
  if (!r || (ids && !ids.some((x) => String(x) === String(r.staffId)))) throw AppError.notFound('Roster entry not found.');
  if (await StaffAttendance.exists({ schoolId, staffId: r.staffId, workDate: r.workDate, shiftKey: String(r.shiftId) })) throw AppError.conflict('Attendance already exists for this shift.', 'HAS_ATTENDANCE');
  const upd = await DutyRoster.findOneAndUpdate({ _id: id, schoolId, active: true, status: 'scheduled' }, { $set: { active: false, status: 'cancelled' } }, { new: true });
  if (!upd) throw AppError.conflict('Only scheduled entries can be cancelled.', 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: 'rosters.cancel', resourceType: 'duty_roster', resourceId: id });
  return { data: { roster: upd.toObject() } };
}

/** Coverage: the original entry becomes 'covered' (so no absence is raised) and the substitute gets their own entry for the same shift. */
export async function substitute(schoolId, grants, actorId, id, { substituteStaffId, reason }, ctx) {
  const r = await DutyRoster.findOne({ _id: id, schoolId, active: true, status: 'scheduled' });
  const ids = await visibleStaffIds(schoolId, grants);
  if (!r || (ids && !ids.some((x) => String(x) === String(r.staffId)))) throw AppError.notFound('Roster entry not found.');
  if (String(substituteStaffId) === String(r.staffId)) throw AppError.validation([{ location: 'body', path: 'substituteStaffId', message: 'The substitute must be a different person' }]);
  const [sub, shift, ctxHr] = await Promise.all([Staff.findOne({ _id: substituteStaffId, schoolId, status: 'active' }).select('userId').lean(), Shift.findOne({ _id: r.shiftId, schoolId }).lean(), hrContext(schoolId)]);
  if (!sub) throw AppError.validation([{ location: 'body', path: 'substituteStaffId', message: 'Substitute does not exist or is not active' }]);
  if (ids && !ids.some((x) => String(x) === String(substituteStaffId))) throw AppError.notFound('Staff member not found.');
  const win = shiftWindow(ymd(r.workDate), shift, ctxHr.tz);
  if (win.end <= new Date()) throw AppError.conflict('That shift has already ended.', 'SHIFT_ENDED');
  if (await StaffAttendance.exists({ schoolId, staffId: r.staffId, workDate: r.workDate, shiftKey: String(r.shiftId) })) throw AppError.conflict('The original person already has attendance for this shift.', 'HAS_ATTENDANCE');
  const others = await DutyRoster.find({ schoolId, staffId: substituteStaffId, active: true, workDate: { $gte: toUtcMidnight(addDaysYmd(ymd(r.workDate), -1)), $lte: toUtcMidnight(addDaysYmd(ymd(r.workDate), 1)) } }).lean();
  const otherShifts = new Map((await Shift.find({ schoolId, _id: { $in: others.map((o) => o.shiftId) } }).lean()).map((s) => [String(s._id), s]));
  if (others.some((o) => otherShifts.get(String(o.shiftId)) && windowsOverlap(shiftWindow(ymd(o.workDate), otherShifts.get(String(o.shiftId)), ctxHr.tz), win))) throw AppError.conflict('The substitute is already rostered at that time.', 'ROSTER_CONFLICT');
  if (await LeaveRequest.exists({ schoolId, staffId: substituteStaffId, status: 'approved', halfDay: 'none', startDate: { $lte: r.workDate }, endDate: { $gte: r.workDate } })) throw AppError.conflict('The substitute is on approved leave.', 'ON_LEAVE');
  const claimed = await DutyRoster.findOneAndUpdate({ _id: id, schoolId, status: 'scheduled' }, { $set: { status: 'covered', coveredByStaffId: substituteStaffId, reason } }, { new: true });
  if (!claimed) throw AppError.conflict('The entry changed concurrently.', 'VERSION_CONFLICT');
  let created;
  try { created = await DutyRoster.create({ schoolId, staffId: substituteStaffId, shiftId: r.shiftId, workDate: r.workDate, locationId: r.locationId, coveringForRosterId: r._id, reason, createdBy: actorId }); }
  catch (err) { await DutyRoster.updateOne({ _id: id }, { $set: { status: 'scheduled' }, $unset: { coveredByStaffId: 1 } }); throw err.code === 11000 ? AppError.conflict('The substitute is already rostered for this shift.', 'ROSTER_CONFLICT') : err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'rosters.substitute', resourceType: 'duty_roster', resourceId: id, reason, changes: { substituteStaffId: String(substituteStaffId), newRosterId: String(created._id) } });
  if (dbReady() && sub.userId) await notifyUsers({ schoolId, userIds: [String(sub.userId)], templateKey: 'task_assigned', dedupeKey: `roster:${created._id}:cover` }); // generic "something needs your attention"
  return { data: { original: claimed.toObject(), substituteRoster: created.toObject() } };
}
