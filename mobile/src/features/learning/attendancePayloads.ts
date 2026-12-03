import { isTimeOfDay } from '../../lib/format';

export const ATTENDANCE_STATUSES = ['present', 'absent', 'late', 'excused', 'on_leave'] as const;
export type AttStatus = (typeof ATTENDANCE_STATUSES)[number];
export const STATUS_SHORT: Record<AttStatus, string> = { present: 'P', absent: 'A', late: 'L', excused: 'E', on_leave: 'Leave' };
export type Mark = { status: AttStatus; arrivalTime?: string; remarks?: string };

const withExtras = (m: Mark) => {
  const out: { status: AttStatus; arrivalTime?: string; remarks?: string } = { status: m.status };
  if ((m.status === 'present' || m.status === 'late') && m.arrivalTime && isTimeOfDay(m.arrivalTime)) out.arrivalTime = m.arrivalTime;
  if (m.remarks?.trim()) out.remarks = m.remarks.trim().slice(0, 200);
  return out;
};

/** Body for PUT /attendance/sessions/{id}/records. Only marked students are sent (the server needs ≥1 and ≤200). */
export function buildMarkPayload(order: string[], marks: Record<string, Mark | undefined>) {
  return { records: order.filter((id) => marks[id]).map((id) => ({ studentId: id, ...withExtras(marks[id] as Mark) })) };
}

/** Body for POST /attendance/records/{id}/corrections (reason is mandatory, 5-300 characters). */
export function buildCorrectionPayload(mark: Mark, reason: string) {
  return { ...withExtras(mark), reason: reason.trim() };
}

/** Body for POST /attendance/sessions: the date is omitted when blank so the server uses the school's "today". */
export function buildOpenSessionPayload(sectionId: string, date: string) {
  return date.trim() ? { sectionId, date: date.trim() } : { sectionId };
}

export const countMarked = (order: string[], marks: Record<string, Mark | undefined>) => order.filter((id) => marks[id]).length;
export const unmarkedIds = (order: string[], marks: Record<string, Mark | undefined>) => order.filter((id) => !marks[id]);
