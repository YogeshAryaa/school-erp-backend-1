import { DAY_MS } from '../../shared/utils/dates.js';

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Attendance % = (present + late) / (present + late + absent). Excused and on-leave days are excluded from the
 * denominator so approved absences do not hurt the percentage. null when there is nothing to count.
 */
export function attendanceSummary(records) {
  const c = { total: 0, present: 0, late: 0, absent: 0, excused: 0, onLeave: 0 };
  for (const r of records) {
    c.total += 1;
    if (r.status === 'on_leave') c.onLeave += 1; else c[r.status] += 1;
  }
  const counted = c.present + c.late + c.absent;
  return { ...c, countedDays: counted, percentage: counted ? round2(((c.present + c.late) / counted) * 100) : null };
}

/** Sessions may only be created for today or a past date inside the correction window (days), never the future. */
export function sessionDateProblem(dateYmd, todayYmd, windowDays) {
  if (dateYmd > todayYmd) return { code: 'FUTURE_DATE', message: 'Attendance cannot be taken for a future date' };
  const diff = Math.round((new Date(`${todayYmd}T00:00:00Z`) - new Date(`${dateYmd}T00:00:00Z`)) / DAY_MS);
  if (diff > windowDays) return { code: 'DATE_OUT_OF_WINDOW', message: `Attendance can only be created up to ${windowDays} days back` };
  return null;
}
export const withinCorrectionWindow = (sessionDateYmd, todayYmd, windowDays) => sessionDateProblem(sessionDateYmd, todayYmd, windowDays) === null;

/** Validates a bulk-marking payload against the roster. Returns a list of problems (empty = ok). */
export function validateMarks(records, rosterIds) {
  const problems = []; const seen = new Set();
  records.forEach((r, i) => {
    const sid = String(r.studentId);
    if (seen.has(sid)) problems.push({ index: i, path: 'studentId', message: 'Duplicate student in payload' });
    seen.add(sid);
    if (!rosterIds.has(sid)) problems.push({ index: i, path: 'studentId', message: 'Student is not enrolled in this section' });
    if (r.arrivalTime && !['present', 'late'].includes(r.status)) problems.push({ index: i, path: 'arrivalTime', message: 'Arrival time only applies to present or late' });
  });
  return problems;
}
export const unmarked = (rosterIds, markedIds) => [...rosterIds].filter((id) => !markedIds.has(id));

export const SESSION_TRANSITIONS = { draft: ['submitted'], submitted: ['locked'], locked: [] };
export const monthKey = (d) => d.toISOString().slice(0, 7);
