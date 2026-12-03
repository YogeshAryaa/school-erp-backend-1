import { addDays, DAY_MS } from '../../shared/utils/dates.js';

const pad = (n) => String(n).padStart(2, '0');
export const addDaysYmd = (ymd, n) => addDays(new Date(`${ymd}T00:00:00Z`), n).toISOString().slice(0, 10);

/** Offset (ms) of `tz` from UTC at a given instant: positive east of Greenwich. */
export function tzOffsetMs(date, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(date).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(date.getTime() / 1000) * 1000;
}
/** The UTC instant at which the wall clock in `tz` reads `ymd hh:mm` (two passes so DST changes are handled). */
export function zonedToUtc(ymd, hhmm, tz) {
  const [y, m, d] = ymd.split('-').map(Number); const [h, mi] = hhmm.split(':').map(Number);
  const naive = Date.UTC(y, m - 1, d, h, mi);
  let guess = naive - tzOffsetMs(new Date(naive), tz);
  guess = naive - tzOffsetMs(new Date(guess), tz);
  return new Date(guess);
}

/** A shift whose end time is not after its start time ends on the NEXT calendar day. */
export const isOvernight = (shift) => shift.endTime <= shift.startTime;
export function shiftWindow(workDateYmd, shift, tz) {
  const start = zonedToUtc(workDateYmd, shift.startTime, tz);
  const end = zonedToUtc(isOvernight(shift) ? addDaysYmd(workDateYmd, 1) : workDateYmd, shift.endTime, tz);
  return { start, end };
}
export const windowsOverlap = (a, b) => a.start < b.end && b.start < a.end;

/**
 * Chooses which rostered shift a check-in belongs to: the earliest whose window contains `now`,
 * allowing check-in up to `opensBeforeMin` minutes before the start. Works across midnight for overnight shifts.
 * candidates: [{ rosterId, shiftId, workDate, start, end }]
 */
export function pickShift(candidates, now, opensBeforeMin = 120) {
  const fit = candidates.filter((c) => now >= new Date(c.start.getTime() - opensBeforeMin * 60000) && now <= c.end).sort((a, b) => a.start - b.start);
  return fit[0] ?? null;
}

export const MAX_SHIFT_MINUTES = 20 * 60;
export function timeProblem({ checkInAt, checkOutAt, now = new Date() }) {
  if (checkInAt > now) return 'Check-in cannot be in the future';
  if (checkOutAt) {
    if (checkOutAt > now) return 'Check-out cannot be in the future';
    if (checkOutAt <= checkInAt) return 'Check-out must be after check-in';
    if ((checkOutAt - checkInAt) / 60000 > MAX_SHIFT_MINUTES) return 'A single attendance record cannot exceed 20 hours';
  }
  return null;
}

/**
 * Derives status and minutes from the times and the shift window (window null = unscheduled work: no late/early/overtime).
 * Late = arrival after start + grace (counted from the start). Early = leaving before end - grace. Overtime only when enabled.
 */
export function deriveAttendance({ window, checkInAt, checkOutAt, policy }) {
  const p = { lateGraceMinutes: 10, earlyDepartureGraceMinutes: 10, halfDayMinutes: 240, overtimeEnabled: false, overtimeAfterMinutes: 30, ...policy };
  const min = (ms) => Math.ceil(ms / 60000);
  const late = window && checkInAt > new Date(window.start.getTime() + p.lateGraceMinutes * 60000) ? min(checkInAt - window.start) : 0;
  const worked = checkOutAt ? Math.floor((checkOutAt - checkInAt) / 60000) : null;
  const early = window && checkOutAt && checkOutAt < new Date(window.end.getTime() - p.earlyDepartureGraceMinutes * 60000) ? min(window.end - checkOutAt) : 0;
  const overtime = window && checkOutAt && p.overtimeEnabled && checkOutAt > new Date(window.end.getTime() + p.overtimeAfterMinutes * 60000) ? Math.floor((checkOutAt - window.end) / 60000) : 0;
  let status = late > 0 ? 'late' : 'present';
  if (checkOutAt && worked < p.halfDayMinutes) status = 'half_day';
  return { status, lateMinutes: late, earlyDepartureMinutes: early, workedMinutes: worked, overtimeMinutes: overtime };
}

// ---------------------------------------------------------------- leave
/** Leave is counted in HALF-DAYS (integers) so balances never hold fractions. Weekly offs and holidays are not charged. */
export function leaveHalfDays({ workingDays, halfDay }) {
  if (halfDay && halfDay !== 'none') return workingDays.length === 1 ? 1 : null; // a half day applies to exactly one working day
  return workingDays.length * 2;
}
export const dateRangesIntersect = (a, b) => a.startDate <= b.endDate && b.startDate <= a.endDate;
export const hasBalance = ({ entitledHalf, adjustedHalf = 0, usedHalf }, requestHalf) => usedHalf + requestHalf <= entitledHalf + adjustedHalf;
export const LEAVE_TRANSITIONS = { pending: ['approved', 'rejected', 'cancelled'], approved: ['cancelled'], rejected: [], cancelled: [] };
export const canMoveLeave = (from, to) => LEAVE_TRANSITIONS[from]?.includes(to) ?? false;
export { DAY_MS, pad };
