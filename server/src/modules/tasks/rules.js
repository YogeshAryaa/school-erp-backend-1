import { AppError } from '../../shared/errors/AppError.js';
import { addDaysYmd } from '../hr/rules.js';

export const TRANSITIONS = {
  open: ['in_progress', 'cancelled'], in_progress: ['paused', 'completed', 'cancelled'], paused: ['in_progress', 'cancelled'],
  completed: ['verified', 'in_progress'], verified: [], cancelled: [],
};
export const canMove = (from, to) => TRANSITIONS[from]?.includes(to) ?? false;
export const assertMove = (from, to) => { if (!canMove(from, to)) throw AppError.conflict(`A ${from.replace('_', ' ')} task cannot become ${to.replace('_', ' ')}.`, 'INVALID_STATE_TRANSITION'); };
export const OPEN_STATES = ['open', 'in_progress', 'paused'];
export const PRIORITY_RANK = { low: 0, normal: 1, high: 2, critical: 3 };

export const missingRequiredItems = (checklist) => checklist.filter((c) => c.required && !c.done).map((c) => c.label);
export const isOverdue = (t, now = new Date()) => OPEN_STATES.includes(t.status) && t.dueAt < now;
/** Only high/critical tasks escalate, once, after being overdue for `minutes`. */
export const escalationDue = (t, now, minutes) => ['high', 'critical'].includes(t.priority) && !t.escalatedAt && isOverdue(t, now) && now - t.dueAt >= minutes * 60000;

const dow = (ymd) => new Date(`${ymd}T00:00:00Z`).getUTCDay();
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);
const monthsBetween = (a, b) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
const daysInMonth = (ymd) => new Date(Date.UTC(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)), 0)).getUTCDate();

/**
 * Dates (YYYY-MM-DD) on which a recurring schedule fires within [from, to].
 * daily: every N days from start; weekly: chosen weekdays every N weeks (weeks start on Sunday, counted from the start date's week);
 * monthly: the given day every N months, clamped to the month's last day (31st -> 30th/28th).
 */
export function occurrencesBetween({ recurrence, startDate, endDate }, from, to) {
  const lo = from > startDate ? from : startDate; const hi = endDate && endDate < to ? endDate : to;
  const out = [];
  for (let d = lo; d <= hi; d = addDaysYmd(d, 1)) {
    const since = daysBetween(startDate, d);
    if (recurrence.freq === 'daily') { if (since % recurrence.interval === 0) out.push(d); }
    else if (recurrence.freq === 'weekly') {
      const startWeek = addDaysYmd(startDate, -dow(startDate));
      const weekIndex = Math.floor(daysBetween(startWeek, d) / 7);
      if (recurrence.weekdays.includes(dow(d)) && weekIndex % recurrence.interval === 0) out.push(d);
    } else {
      const m = monthsBetween(startDate, d);
      if (m >= 0 && m % recurrence.interval === 0 && Number(d.slice(8, 10)) === Math.min(recurrence.dayOfMonth, daysInMonth(d))) out.push(d);
    }
  }
  return out;
}

/**
 * Pure task visibility. ctx = { meId, meDeptId, reportIds, deptStaffIds }.
 * Workers (tasks.execute / tasks.report) see only: tasks assigned to them, tasks they reported, their department's unclaimed pool.
 * Supervisors (assigned_records) see their direct reports' tasks and unassigned triage tasks; department scope likewise per department.
 */
export function buildTaskFilter(grants, ctx) {
  if (grants.some((g) => !['tasks.execute', 'tasks.report'].includes(g.code) && g.scope?.type === 'school')) return { mode: 'all' };
  const ors = [];
  const own = () => { ors.push({ assigneeStaffId: ctx.meId }, { reportedByStaffId: ctx.meId }); if (ctx.meDeptId) ors.push({ assigneeStaffId: null, assigneeDepartmentId: ctx.meDeptId }); };
  const triage = { assigneeStaffId: null, assigneeDepartmentId: null, status: 'open' };
  for (const g of grants) {
    if (!ctx.meId && g.scope?.type !== 'department') continue;
    if (['tasks.execute', 'tasks.report'].includes(g.code) || g.scope?.type === 'own_records') own();
    else if (g.scope?.type === 'assigned_records') ors.push({ assigneeStaffId: { $in: [...ctx.reportIds, ctx.meId] } }, { reportedByStaffId: ctx.meId }, triage);
    else if (g.scope?.type === 'department' && g.scope.refs?.length) ors.push({ assigneeDepartmentId: { $in: g.scope.refs } }, { assigneeStaffId: { $in: ctx.deptStaffIds } }, triage);
  }
  return ors.length ? { mode: 'filter', filter: { $or: ors } } : { mode: 'none' };
}
