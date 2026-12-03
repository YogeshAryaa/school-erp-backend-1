import { describe, it, expect } from 'vitest';
import { zonedToUtc, tzOffsetMs, shiftWindow, isOvernight, windowsOverlap, pickShift, deriveAttendance, timeProblem, leaveHalfDays, hasBalance, canMoveLeave, addDaysYmd } from '../../src/modules/hr/rules.js';
import { canMove, occurrencesBetween, escalationDue, buildTaskFilter, missingRequiredItems, isOverdue, TRANSITIONS } from '../../src/modules/tasks/rules.js';
import { scopeToStaffFilter } from '../../src/modules/staff/rules.js';
import * as hrVal from '../../src/modules/hr/validation.js';
import * as taskVal from '../../src/modules/tasks/validation.js';
import { renderTemplate } from '../../src/modules/notifications/templates.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { PERMISSION_SET } from '../../src/shared/permissions/catalogue.js';

const oid = '64b7f0c2a1b2c3d4e5f60099';
const d = (s) => new Date(s);
const by = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, r]));

describe('time zones and shift windows', () => {
  it('converts school wall-clock time to UTC (India has no DST)', () => {
    expect(zonedToUtc('2026-10-15', '09:00', 'Asia/Kolkata').toISOString()).toBe('2026-10-15T03:30:00.000Z');
    expect(tzOffsetMs(d('2026-10-15T00:00:00Z'), 'Asia/Kolkata')).toBe(5.5 * 3600000);
  });
  it('handles daylight-saving changes in other time zones', () => {
    expect(zonedToUtc('2026-07-01', '09:00', 'America/New_York').toISOString()).toBe('2026-07-01T13:00:00.000Z'); // EDT, UTC-4
    expect(zonedToUtc('2026-01-15', '09:00', 'America/New_York').toISOString()).toBe('2026-01-15T14:00:00.000Z'); // EST, UTC-5
    expect(zonedToUtc('2026-03-08', '09:00', 'America/New_York').toISOString()).toBe('2026-03-08T13:00:00.000Z'); // the day the clocks change
  });
  it('an overnight shift ends on the next calendar day and belongs to its start date', () => {
    const night = { startTime: '22:00', endTime: '06:00' };
    expect([isOvernight(night), isOvernight({ startTime: '09:00', endTime: '17:00' }), isOvernight({ startTime: '18:00', endTime: '00:00' })]).toEqual([true, false, true]);
    const w = shiftWindow('2026-10-15', night, 'Asia/Kolkata');
    expect([w.start.toISOString(), w.end.toISOString()]).toEqual(['2026-10-15T16:30:00.000Z', '2026-10-16T00:30:00.000Z']);
    expect((w.end - w.start) / 3600000).toBe(8);
    expect(addDaysYmd('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('windows overlap only when they truly intersect, including across midnight', () => {
    const day = shiftWindow('2026-10-16', { startTime: '00:00', endTime: '08:00' }, 'Asia/Kolkata');
    const night = shiftWindow('2026-10-15', { startTime: '22:00', endTime: '06:00' }, 'Asia/Kolkata');
    expect(windowsOverlap(night, day)).toBe(true); // the night shift runs into the next morning
    expect(windowsOverlap(night, shiftWindow('2026-10-16', { startTime: '06:00', endTime: '14:00' }, 'Asia/Kolkata'))).toBe(false); // back-to-back is fine
  });
});

describe('check-in shift selection and attendance maths', () => {
  const tz = 'Asia/Kolkata';
  const cand = (date, s, e, id) => ({ rosterId: id, shiftId: id, workDate: d(`${date}T00:00:00Z`), ...shiftWindow(date, { startTime: s, endTime: e }, tz) });
  it('picks the shift whose window contains now, allowing early arrival; works after midnight for overnight shifts', () => {
    const morning = cand('2026-10-15', '09:00', '17:00', 'm'); const night = cand('2026-10-14', '22:00', '06:00', 'n');
    expect(pickShift([morning], d('2026-10-15T01:30:00Z'))).toMatchObject({ rosterId: 'm' }); // 07:00 IST: 2h before start
    expect(pickShift([morning], d('2026-10-15T00:00:00Z'))).toBeNull(); // 05:30 IST: too early
    expect(pickShift([morning], d('2026-10-15T12:00:00Z'))).toBeNull(); // after the shift ended
    expect(pickShift([night, morning], d('2026-10-14T23:00:00Z'))).toMatchObject({ rosterId: 'n' }); // 04:30 IST on the 15th, still the night shift of the 14th
    expect(pickShift([], d('2026-10-15T04:00:00Z'))).toBeNull();
  });
  const w = shiftWindow('2026-10-15', { startTime: '09:00', endTime: '17:00' }, tz);
  const at = (hhmm) => zonedToUtc('2026-10-15', hhmm, tz);
  it('on time within the grace period; late counted from the start once past the grace', () => {
    expect(deriveAttendance({ window: w, checkInAt: at('09:05'), checkOutAt: null })).toMatchObject({ status: 'present', lateMinutes: 0 });
    expect(deriveAttendance({ window: w, checkInAt: at('09:10'), checkOutAt: null }).lateMinutes).toBe(0);
    expect(deriveAttendance({ window: w, checkInAt: at('09:11'), checkOutAt: null })).toMatchObject({ status: 'late', lateMinutes: 11 });
    expect(deriveAttendance({ window: w, checkInAt: at('09:30'), checkOutAt: null }).lateMinutes).toBe(30);
  });
  it('early departure, overtime (only when enabled) and half days', () => {
    expect(deriveAttendance({ window: w, checkInAt: at('09:00'), checkOutAt: at('16:55') }).earlyDepartureMinutes).toBe(0); // inside the grace
    expect(deriveAttendance({ window: w, checkInAt: at('09:00'), checkOutAt: at('16:00') })).toMatchObject({ earlyDepartureMinutes: 60, workedMinutes: 420, status: 'present' });
    expect(deriveAttendance({ window: w, checkInAt: at('09:00'), checkOutAt: at('18:00') }).overtimeMinutes).toBe(0);
    expect(deriveAttendance({ window: w, checkInAt: at('09:00'), checkOutAt: at('18:00'), policy: { overtimeEnabled: true } }).overtimeMinutes).toBe(60);
    expect(deriveAttendance({ window: w, checkInAt: at('09:00'), checkOutAt: at('17:10'), policy: { overtimeEnabled: true } }).overtimeMinutes).toBe(0); // under the 30 min threshold
    expect(deriveAttendance({ window: w, checkInAt: at('09:00'), checkOutAt: at('12:30') }).status).toBe('half_day'); // 3.5h < 4h
  });
  it('unscheduled work has no late, early or overtime', () => {
    expect(deriveAttendance({ window: null, checkInAt: at('11:00'), checkOutAt: at('15:00'), policy: { overtimeEnabled: true } })).toEqual({ status: 'present', lateMinutes: 0, earlyDepartureMinutes: 0, workedMinutes: 240, overtimeMinutes: 0 });
  });
  it('validates times: no future, check-out after check-in, at most 20 hours', () => {
    const now = d('2026-10-15T12:00:00Z');
    expect(timeProblem({ checkInAt: d('2026-10-15T13:00:00Z'), now })).toMatch(/future/);
    expect(timeProblem({ checkInAt: d('2026-10-15T04:00:00Z'), checkOutAt: d('2026-10-15T03:00:00Z'), now })).toMatch(/after check-in/);
    expect(timeProblem({ checkInAt: d('2026-10-14T00:00:00Z'), checkOutAt: d('2026-10-15T00:00:00Z'), now })).toMatch(/20 hours/);
    expect(timeProblem({ checkInAt: d('2026-10-15T04:00:00Z'), checkOutAt: d('2026-10-15T11:00:00Z'), now })).toBeNull();
  });
});

describe('leave arithmetic (half-days, integers)', () => {
  const days = (n) => Array.from({ length: n }, (_, i) => `2026-11-0${i + 2}`);
  it('charges two half-days per working day, one for a half day, and refuses a multi-day half day', () => {
    expect(leaveHalfDays({ workingDays: days(3), halfDay: 'none' })).toBe(6);
    expect(leaveHalfDays({ workingDays: days(1), halfDay: 'first' })).toBe(1);
    expect(leaveHalfDays({ workingDays: days(2), halfDay: 'second' })).toBeNull();
    expect(leaveHalfDays({ workingDays: [], halfDay: 'none' })).toBe(0);
  });
  it('balance check and leave state machine', () => {
    expect(hasBalance({ entitledHalf: 24, usedHalf: 20 }, 4)).toBe(true); expect(hasBalance({ entitledHalf: 24, usedHalf: 20 }, 5)).toBe(false);
    expect(hasBalance({ entitledHalf: 24, adjustedHalf: 2, usedHalf: 24 }, 2)).toBe(true);
    for (const [a, b] of [['pending', 'approved'], ['pending', 'rejected'], ['pending', 'cancelled'], ['approved', 'cancelled']]) expect(canMoveLeave(a, b), `${a}->${b}`).toBe(true);
    for (const [a, b] of [['approved', 'rejected'], ['rejected', 'approved'], ['cancelled', 'approved'], ['approved', 'pending']]) expect(canMoveLeave(a, b), `${a}->${b}`).toBe(false);
  });
});

describe('task rules', () => {
  it('state machine: verification only after completion; verified and cancelled are final', () => {
    for (const [a, b] of [['open', 'in_progress'], ['in_progress', 'paused'], ['paused', 'in_progress'], ['in_progress', 'completed'], ['completed', 'verified'], ['completed', 'in_progress'], ['open', 'cancelled']]) expect(canMove(a, b), `${a}->${b}`).toBe(true);
    for (const [a, b] of [['open', 'completed'], ['open', 'verified'], ['paused', 'completed'], ['verified', 'in_progress'], ['cancelled', 'open'], ['completed', 'cancelled']]) expect(canMove(a, b), `${a}->${b}`).toBe(false);
    expect(TRANSITIONS.verified).toEqual([]); expect(TRANSITIONS.cancelled).toEqual([]);
  });
  it('checklist, overdue and escalation', () => {
    expect(missingRequiredItems([{ label: 'A', required: true, done: false }, { label: 'B', required: false, done: false }, { label: 'C', required: true, done: true }])).toEqual(['A']);
    const now = d('2026-10-15T12:00:00Z');
    const t = (o) => ({ status: 'open', priority: 'critical', dueAt: d('2026-10-15T11:00:00Z'), ...o });
    expect(isOverdue(t(), now)).toBe(true); expect(isOverdue(t({ status: 'completed' }), now)).toBe(false);
    expect(escalationDue(t(), now, 30)).toBe(true);
    expect(escalationDue(t({ dueAt: d('2026-10-15T11:45:00Z') }), now, 30)).toBe(false); // only 15 minutes late
    expect(escalationDue(t({ priority: 'normal' }), now, 30)).toBe(false); // only high/critical escalate
    expect(escalationDue(t({ escalatedAt: now }), now, 30)).toBe(false); // once
    expect(escalationDue(t({ status: 'verified' }), now, 30)).toBe(false);
  });
  const occ = (rec, start, from, to, end = null) => occurrencesBetween({ recurrence: { interval: 1, weekdays: [], ...rec }, startDate: start, endDate: end }, from, to);
  it('daily, weekly and monthly recurrence (with intervals, clamping and end dates)', () => {
    expect(occ({ freq: 'daily' }, '2026-10-01', '2026-10-03', '2026-10-05')).toEqual(['2026-10-03', '2026-10-04', '2026-10-05']);
    expect(occ({ freq: 'daily', interval: 2 }, '2026-10-01', '2026-10-01', '2026-10-08')).toEqual(['2026-10-01', '2026-10-03', '2026-10-05', '2026-10-07']);
    expect(occ({ freq: 'weekly', weekdays: [1, 3] }, '2026-10-01', '2026-10-05', '2026-10-14')).toEqual(['2026-10-05', '2026-10-07', '2026-10-12', '2026-10-14']); // Mon + Wed
    expect(occ({ freq: 'weekly', weekdays: [1], interval: 2 }, '2026-10-05', '2026-10-05', '2026-11-02')).toEqual(['2026-10-05', '2026-10-19', '2026-11-02']);
    expect(occ({ freq: 'monthly', dayOfMonth: 31 }, '2026-01-01', '2026-02-01', '2026-04-30')).toEqual(['2026-02-28', '2026-03-31', '2026-04-30']); // 31st clamps to the month end
    expect(occ({ freq: 'monthly', dayOfMonth: 15, interval: 2 }, '2026-01-15', '2026-01-01', '2026-06-30')).toEqual(['2026-01-15', '2026-03-15', '2026-05-15']);
    expect(occ({ freq: 'daily' }, '2026-10-01', '2026-10-01', '2026-10-10', '2026-10-03')).toEqual(['2026-10-01', '2026-10-02', '2026-10-03']); // stops at the end date
    expect(occ({ freq: 'daily' }, '2026-10-10', '2026-10-01', '2026-10-12')).toEqual(['2026-10-10', '2026-10-11', '2026-10-12']); // not before the start
  });
  it('visibility: workers see only their own and their pool; supervisors their reports; school-wide sees all; nothing otherwise', () => {
    const ctx = { meId: 'me', meDeptId: 'dept1', reportIds: ['r1', 'r2'], deptStaffIds: ['d1'] };
    const g = (code, type, refs) => ({ code, scope: { type, refs } });
    expect(buildTaskFilter([g('tasks.read', 'school')], ctx)).toEqual({ mode: 'all' });
    expect(buildTaskFilter([g('tasks.execute', 'school')], ctx).mode).toBe('filter'); // execute is ALWAYS own-only, even with a school-wide scope
    const worker = buildTaskFilter([g('tasks.execute', 'own_records'), g('tasks.report', 'own_records')], ctx).filter.$or;
    expect(worker).toEqual(expect.arrayContaining([{ assigneeStaffId: 'me' }, { reportedByStaffId: 'me' }, { assigneeStaffId: null, assigneeDepartmentId: 'dept1' }]));
    expect(JSON.stringify(worker)).not.toContain('r1');
    const sup = buildTaskFilter([g('tasks.read', 'assigned_records')], ctx).filter.$or;
    expect(sup[0]).toEqual({ assigneeStaffId: { $in: ['r1', 'r2', 'me'] } }); expect(sup).toContainEqual({ assigneeStaffId: null, assigneeDepartmentId: null, status: 'open' }); // triage queue
    expect(buildTaskFilter([g('tasks.read', 'department', ['dept1'])], ctx).filter.$or[0]).toEqual({ assigneeDepartmentId: { $in: ['dept1'] } });
    expect(buildTaskFilter([g('tasks.read', 'linked_children')], ctx).mode).toBe('none');
    expect(buildTaskFilter([g('tasks.read', 'assigned_records')], { ...ctx, meId: null }).mode).toBe('none');
  });
});

describe('staff scope for direct reports', () => {
  it('assigned_records means the caller\'s direct reports', () => {
    expect(scopeToStaffFilter([{ scope: { type: 'assigned_records' } }], 'u1', 's1')).toEqual({ mode: 'filter', filter: { supervisorId: 's1' } });
    expect(scopeToStaffFilter([{ scope: { type: 'assigned_records' } }], 'u1', null).mode).toBe('none');
    expect(scopeToStaffFilter([{ scope: { type: 'assigned_records' } }, { scope: { type: 'own_records' } }], 'u1', 's1').filter.$or).toHaveLength(2);
  });
});

describe('request schemas', () => {
  it('shift and roster bodies', () => {
    expect(hrVal.shiftBody.safeParse({ name: 'Night', code: 'NIGHT', startTime: '22:00', endTime: '06:00' }).success).toBe(true);
    expect(hrVal.shiftBody.safeParse({ name: 'Bad', code: 'BAD', startTime: '09:00', endTime: '09:00' }).success).toBe(false);
    expect(hrVal.shiftBody.safeParse({ name: 'Bad', code: 'BAD', startTime: '9:00', endTime: '17:00' }).success).toBe(false);
    const roster = { staffIds: [oid], shiftId: oid, from: '2026-11-01', to: '2026-11-30' };
    expect(hrVal.rosterBody.safeParse(roster).data.skipNonWorkingDays).toBe(true);
    expect(hrVal.rosterBody.safeParse({ ...roster, to: '2027-03-01' }).success).toBe(false); // > 92 days
    expect(hrVal.rosterBody.safeParse({ ...roster, staffIds: [] }).success).toBe(false);
  });
  it('attendance and leave bodies are strict', () => {
    expect(hrVal.checkBody.safeParse({}).success).toBe(true);
    for (const extra of [{ status: 'present' }, { checkInAt: '2026-10-15T09:00:00Z' }, { schoolId: oid }]) expect(hrVal.checkBody.safeParse(extra).success, JSON.stringify(extra)).toBe(false);
    expect(hrVal.correctionBody.safeParse({ reason: 'Forgot to check out' }).success).toBe(false); expect(hrVal.correctionBody.safeParse({ status: 'present', reason: 'Was on duty' }).success).toBe(true);
    const leave = { leaveTypeId: oid, startDate: '2026-11-03', endDate: '2026-11-04' };
    expect(hrVal.leaveRequestBody.safeParse(leave).data.halfDay).toBe('none');
    expect(hrVal.leaveRequestBody.safeParse({ ...leave, endDate: '2026-11-02' }).success).toBe(false); expect(hrVal.leaveRequestBody.safeParse({ ...leave, endDate: '2027-02-01' }).success).toBe(false);
    expect(hrVal.leaveRequestBody.safeParse({ ...leave, status: 'approved' }).success).toBe(false);
    expect(hrVal.adjustBody.safeParse({ staffId: oid, leaveTypeId: oid, year: 2026, halfDays: 0, reason: 'Correction' }).success).toBe(false);
  });
  it('task bodies: one assignee, templates or title+category, verification failures need notes, no critical self-reports', () => {
    const base = { title: 'Clean lab', category: 'housekeeping', dueAt: '2030-01-01T10:00:00Z' };
    expect(taskVal.createBody.safeParse(base).success).toBe(true);
    expect(taskVal.createBody.safeParse({ ...base, assigneeStaffId: oid, assigneeDepartmentId: oid }).success).toBe(false);
    expect(taskVal.createBody.safeParse({ dueAt: base.dueAt }).success).toBe(false);
    expect(taskVal.createBody.safeParse({ ...base, status: 'verified' }).success).toBe(false);
    expect(taskVal.verifyBody.safeParse({ result: 'fail' }).success).toBe(false); expect(taskVal.verifyBody.safeParse({ result: 'fail', notes: 'Floor still wet' }).success).toBe(true); expect(taskVal.verifyBody.safeParse({ result: 'pass' }).success).toBe(true);
    expect(taskVal.reportBody.safeParse({ title: 'Water spill', category: 'hygiene', priority: 'high' }).success).toBe(true);
    expect(taskVal.reportBody.safeParse({ title: 'Water spill', category: 'hygiene', priority: 'critical' }).success).toBe(false);
    const sched = { title: 'Daily clean', category: 'housekeeping', assigneeDepartmentId: oid, startDate: '2026-11-01', recurrence: { freq: 'weekly', weekdays: [1, 3], timeOfDay: '08:00' } };
    expect(taskVal.scheduleBody.safeParse(sched).success).toBe(true);
    expect(taskVal.scheduleBody.safeParse({ ...sched, recurrence: { freq: 'weekly', weekdays: [], timeOfDay: '08:00' } }).success).toBe(false);
    expect(taskVal.scheduleBody.safeParse({ ...sched, recurrence: { freq: 'monthly', timeOfDay: '08:00' } }).success).toBe(false);
    expect(taskVal.scheduleBody.safeParse({ ...sched, assigneeStaffId: oid }).success).toBe(false);
  });
  it('notification templates exist for the new events, in both languages, without detail', () => {
    for (const key of ['task_assigned', 'task_escalated', 'leave_decision']) for (const lang of ['en', 'hi']) { const m = renderTemplate(key, lang, {}); expect(m.subject && m.body).toBeTruthy(); expect(`${m.subject} ${m.body}`).not.toMatch(/\d{2,}|sick|medical|salary/i); }
  });
});

describe('role templates after Phase I', () => {
  it('every employee role can record own attendance, request leave, work and report tasks; portal roles cannot', () => {
    for (const r of ROLE_TEMPLATES) {
      const has = ['hr.attendance.mark', 'hr.leave.request', 'tasks.execute', 'tasks.report'].every((p) => r.permissions.includes(p));
      expect(has, r.key).toBe(!['PARENT', 'STUDENT'].includes(r.key));
    }
  });
  it('only HR (and School Admin) can record others\' attendance, correct it and manage leave types and rosters', () => {
    for (const p of ['hr.attendance.mark_others', 'hr.attendance.correct', 'hr.leave.manage', 'hr.shifts.manage']) expect(ROLE_TEMPLATES.filter((r) => r.permissions.includes(p)).map((r) => r.key).sort(), p).toEqual(['HR_MANAGER', 'SCHOOL_ADMIN']);
  });
  it('supervisors work on their DIRECT REPORTS: assigned_records scope, can verify tasks and approve leave, but not manage leave types or correct payroll-relevant attendance', () => {
    for (const k of ['HOUSEKEEPING_SUPERVISOR', 'MAINTENANCE_SUPERVISOR', 'TRANSPORT_SUPERVISOR', 'SECURITY_SUPERVISOR']) {
      expect(by[k].defaultScope, k).toBe('assigned_records');
      expect(by[k].permissions).toEqual(expect.arrayContaining(['tasks.verify', 'tasks.assign', 'hr.leave.approve', 'hr.attendance.read']));
      for (const p of ['hr.leave.manage', 'hr.attendance.correct', 'hr.attendance.mark_others']) expect(by[k].permissions, `${k}:${p}`).not.toContain(p);
    }
  });
  it('principal oversees (reads, approves leave) but does not edit attendance; workers cannot assign, verify or read all tasks', () => {
    expect(by.PRINCIPAL.permissions).toEqual(expect.arrayContaining(['hr.attendance.read', 'hr.leave.approve', 'tasks.read'])); expect(by.PRINCIPAL.permissions).not.toContain('hr.attendance.correct');
    for (const k of ['HOUSEKEEPING_WORKER', 'OFFICE_HELPER', 'MAINTENANCE_TECHNICIAN', 'TEACHER', 'ACCOUNTANT', 'GATE_GUARD']) for (const p of ['tasks.read', 'tasks.assign', 'tasks.verify', 'tasks.create', 'hr.attendance.read', 'hr.leave.approve']) expect(by[k].permissions, `${k}:${p}`).not.toContain(p);
  });
  it('all template permissions exist', () => { for (const r of ROLE_TEMPLATES) for (const p of r.permissions) expect(PERMISSION_SET.has(p), `${r.key}:${p}`).toBe(true); });
});
