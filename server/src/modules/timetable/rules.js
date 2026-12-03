import { hhmmToMinutes } from '../../shared/utils/dates.js';

/** Periods overlap when their time ranges intersect (a period ending at 09:00 and one starting at 09:00 do not). */
export const periodsOverlap = (a, b) => hhmmToMinutes(a.startTime) < hhmmToMinutes(b.endTime) && hhmmToMinutes(b.startTime) < hhmmToMinutes(a.endTime);
export const dateRangesOverlap = (a, b) => a.effectiveFrom <= (b.effectiveTo ?? new Date('9999-12-31')) && b.effectiveFrom <= (a.effectiveTo ?? new Date('9999-12-31'));

/**
 * Pure timetable evaluation. Returns { errors, conflicts }.
 * candidate entries: [{ dayOfWeek, periodId, subjectId, teacherStaffId, roomId }]
 * ctx: { weeklyOffDays, periods: Map(id -> {isBreak,status}), assignments: Set('subjectId|teacherId'),
 *        others: [{ timetableId, sectionId, dayOfWeek, periodId, teacherStaffId, roomId }] (published, date-overlapping) }
 */
export function evaluateTimetable(entries, { weeklyOffDays = [0], periods, assignments, others = [] }) {
  const errors = []; const conflicts = [];
  const seen = new Set();
  entries.forEach((e, i) => {
    const at = { index: i, dayOfWeek: e.dayOfWeek, periodId: String(e.periodId) };
    const key = `${e.dayOfWeek}|${e.periodId}`;
    if (seen.has(key)) errors.push({ ...at, code: 'DUPLICATE_SLOT', message: 'This section already has a class in that slot' });
    seen.add(key);
    if (weeklyOffDays.includes(e.dayOfWeek)) errors.push({ ...at, code: 'WEEKLY_OFF_DAY', message: 'That day is a weekly off day' });
    const p = periods.get(String(e.periodId));
    if (!p || p.status !== 'active') errors.push({ ...at, code: 'UNKNOWN_PERIOD', message: 'Period does not exist or is archived' });
    else if (p.isBreak) errors.push({ ...at, code: 'BREAK_PERIOD', message: 'Cannot schedule a class in a break period' });
    if (!assignments.has(`${e.subjectId}|${e.teacherStaffId}`)) errors.push({ ...at, code: 'TEACHER_NOT_ASSIGNED', message: 'Teacher is not the assigned teacher for this section and subject' });
    for (const o of others) {
      if (o.dayOfWeek !== e.dayOfWeek || String(o.periodId) !== String(e.periodId)) continue;
      const withInfo = { timetableId: String(o.timetableId), sectionId: String(o.sectionId) };
      if (String(o.teacherStaffId) === String(e.teacherStaffId)) conflicts.push({ ...at, type: 'TEACHER', with: withInfo });
      if (e.roomId && o.roomId && String(o.roomId) === String(e.roomId)) conflicts.push({ ...at, type: 'ROOM', with: withInfo });
    }
  });
  return { errors, conflicts, valid: errors.length === 0 && conflicts.length === 0 };
}
