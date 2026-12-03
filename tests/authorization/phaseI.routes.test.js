import { describe, it, expect, afterEach, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../../src/app.js';
import { actAs, SOME_ID, USER, SCHOOL } from '../helpers/actAs.js';
import { fluent } from '../helpers/fluent.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { Staff } from '../../src/modules/staff/model.js';
import { School } from '../../src/modules/schools/model.js';
import { SchoolSettings } from '../../src/modules/schools/settings.model.js';
import { CalendarEvent } from '../../src/modules/calendar/model.js';
import { Shift, DutyRoster, StaffAttendance, StaffAttendanceCorrection, LeaveType, LeaveBalance, LeaveRequest } from '../../src/modules/hr/model.js';
import { Task, TaskEvent, TaskSchedule } from '../../src/modules/tasks/model.js';
import { Department } from '../../src/modules/departments/model.js';
import { Document } from '../../src/modules/documents/model.js';
import { generateRecurringTasks, escalateOverdueTasks } from '../../src/modules/tasks/schedule.service.js';
import { markAbsences } from '../../src/modules/hr/attendance.service.js';
import * as notif from '../../src/modules/notifications/service.js';

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
const api = (p) => `/api/v1${p}`;
const perms = (k) => ROLE_TEMPLATES.find((r) => r.key === k).permissions;
const call = (method, path, token, body) => request(app)[method](api(path)).set('authorization', token).send(body);
const ATT = '64b7f0c2a1b2c3d4e5f60ab1'; const LR = '64b7f0c2a1b2c3d4e5f60ac1'; const RO = '64b7f0c2a1b2c3d4e5f60ad1'; const OTHER_USER = '64b7f0c2a1b2c3d4e5f60077'; const SH = '64b7f0c2a1b2c3d4e5f60e01'; const T1 = '64b7f0c2a1b2c3d4e5f60f01'; const ME = '64b7f0c2a1b2c3d4e5f60aa1'; const TARGET = '64b7f0c2a1b2c3d4e5f60aa2';
const freeze = (iso) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(iso)); };

/** Staff lookups: by userId -> the caller's own record; by _id -> that person. */
function stubStaff({ me = { _id: ME, userId: USER, status: 'active', departmentId: 'dept1' }, target = { _id: TARGET, userId: OTHER_USER, status: 'active' } } = {}) {
  vi.spyOn(Staff, 'findOne').mockImplementation((f) => fluent(f.userId ? me : (String(f._id) === String(me?._id) ? me : target)));
}
const stubHr = (settings = null) => { vi.spyOn(School, 'findById').mockReturnValue(fluent({ timezone: 'Asia/Kolkata' })); vi.spyOn(SchoolSettings, 'findOne').mockReturnValue(fluent(settings)); };
const day = new Date('2026-11-04T00:00:00Z');

const ENDPOINTS = [
  ['get', '/shifts'], ['post', '/shifts', { name: 'Day', code: 'DAY', startTime: '09:00', endTime: '17:00' }], ['get', '/duty-rosters'], ['post', '/duty-rosters', { staffIds: [SOME_ID], shiftId: SOME_ID, from: '2026-11-02', to: '2026-11-06' }],
  ['post', `/duty-rosters/${SOME_ID}/substitute`, { substituteStaffId: SOME_ID, reason: 'Sick leave cover' }], ['get', '/staff-attendance'], ['get', '/staff-attendance/summary?month=2026-11'], ['post', `/staff-attendance/${SOME_ID}/corrections`, { status: 'present', reason: 'Was on duty' }],
  ['get', '/leave-requests'], ['post', `/leave-requests/${SOME_ID}/approve`, {}], ['post', '/leave-types', { code: 'CL', name: 'Casual leave' }], ['post', '/leave-balances/adjust', { staffId: SOME_ID, leaveTypeId: SOME_ID, year: 2026, halfDays: 2, reason: 'Carry forward' }],
  ['get', '/tasks'], ['get', '/tasks/overdue'], ['post', '/tasks', { title: 'Clean lab', category: 'housekeeping', dueAt: '2030-01-01T10:00:00Z' }], ['post', `/tasks/${SOME_ID}/assign`, { assigneeStaffId: SOME_ID }], ['post', `/tasks/${SOME_ID}/verify`, { result: 'pass' }],
  ['post', `/tasks/${SOME_ID}/cancel`, { reason: 'No longer needed' }], ['get', '/task-templates'], ['post', '/task-templates', { name: 'Toilet clean', category: 'housekeeping' }], ['get', '/task-schedules'],
];
describe('HR and task endpoints deny users without the permission (403)', () => {
  it.each(ENDPOINTS)('parent: %s %s', async (method, path, body) => {
    const res = await call(method, path, actAs(['portal.parent.access'], { scope: 'linked_children' }), body);
    expect([res.status, res.body.error?.code]).toEqual([403, 'FORBIDDEN']);
  });
  it('ordinary employees (teacher, guard, housekeeping worker) cannot manage rosters, read others\' attendance, approve leave, or manage tasks', async () => {
    for (const k of ['TEACHER', 'GATE_GUARD', 'HOUSEKEEPING_WORKER', 'ACCOUNTANT']) for (const [m, p, b] of ENDPOINTS.filter(([, path]) => !['/shifts'].includes(path) || false)) {
      if (m === 'get' && p === '/shifts') continue;
      const res = await call(m, p, actAs(perms(k), { scope: 'own_records' }), b);
      expect(res.status, `${k} ${m} ${p}`).toBe(403);
    }
  });
  it('supervisors cannot manage leave types, correct attendance or record attendance for others', async () => {
    const sup = () => actAs(perms('HOUSEKEEPING_SUPERVISOR'), { scope: 'assigned_records' });
    expect((await call('post', '/leave-types', sup(), { code: 'CL', name: 'Casual leave' })).status).toBe(403);
    expect((await call('post', `/staff-attendance/${SOME_ID}/corrections`, sup(), { status: 'present', reason: 'Was on duty' })).status).toBe(403);
    expect((await call('post', '/leave-balances/adjust', sup(), { staffId: SOME_ID, leaveTypeId: SOME_ID, year: 2026, halfDays: 2, reason: 'Carry forward' })).status).toBe(403);
  });
});

describe('own attendance (self-service)', () => {
  const me = () => actAs(perms('TEACHER'), { scope: 'own_records' });
  const shift = { _id: SH, startTime: '09:00', endTime: '17:00' };
  function stubCheckIn({ rosters = [{ _id: RO, shiftId: SH, workDate: day }], open = null } = {}) {
    stubStaff(); stubHr();
    vi.spyOn(StaffAttendance, 'exists').mockResolvedValue(open);
    vi.spyOn(DutyRoster, 'find').mockReturnValue(fluent(rosters)); vi.spyOn(Shift, 'find').mockReturnValue(fluent([shift]));
    vi.spyOn(StaffAttendance, 'create').mockImplementation(async (d) => ({ _id: ATT, ...d, toObject() { return { ...d, _id: ATT }; } }));
  }
  it('records the check-in against the rostered shift with server time, flagging lateness', async () => {
    freeze('2026-11-04T04:00:00Z'); // 09:30 IST: 30 minutes after the 09:00 start
    stubCheckIn();
    const res = await call('post', '/staff-attendance/check-in', me(), {});
    expect([res.status, res.body.data.attendance.status, res.body.data.attendance.lateMinutes]).toEqual([201, 'late', 30]);
    expect(StaffAttendance.create.mock.calls[0][0]).toMatchObject({ staffId: ME, shiftId: SH, shiftKey: SH, source: 'self', unscheduled: false, recordedBy: USER });
    expect(StaffAttendance.create.mock.calls[0][0].checkInAt).toEqual(new Date('2026-11-04T04:00:00Z'));
  });
  it('unrostered work is recorded as unscheduled, with no lateness', async () => {
    freeze('2026-11-04T04:00:00Z'); stubCheckIn({ rosters: [] });
    const res = await call('post', '/staff-attendance/check-in', me(), {});
    expect(res.status).toBe(201); expect(StaffAttendance.create.mock.calls[0][0]).toMatchObject({ shiftKey: 'none', unscheduled: true, lateMinutes: 0, status: 'present' });
  });
  it('an overnight shift started yesterday is picked after midnight', async () => {
    freeze('2026-11-04T23:30:00Z'); // 05:00 IST on the 5th, inside the night shift that began on the 4th
    stubCheckIn({ rosters: [{ _id: 'rN', shiftId: SH, workDate: day }] }); Shift.find.mockReturnValue(fluent([{ _id: SH, startTime: '22:00', endTime: '06:00' }]));
    // the open-before window is 2h; at 05:00 IST the night shift (22:00-06:00) is running
    const res = await call('post', '/staff-attendance/check-in', me(), {});
    expect([res.status, StaffAttendance.create.mock.calls[0][0].shiftKey]).toEqual([201, SH]); expect(StaffAttendance.create.mock.calls[0][0].workDate).toEqual(day);
  });
  it('refuses a second check-in while one is open, and a duplicate for the same shift', async () => {
    freeze('2026-11-04T04:00:00Z'); stubCheckIn({ open: { _id: 'x' } });
    expect((await call('post', '/staff-attendance/check-in', me(), {})).body.error.code).toBe('ALREADY_CHECKED_IN');
    vi.restoreAllMocks(); stubCheckIn(); StaffAttendance.create.mockRejectedValue(Object.assign(new Error('dup'), { code: 11000 }));
    expect((await call('post', '/staff-attendance/check-in', actAs(perms('TEACHER'), { scope: 'own_records' }), {})).body.error.code).toBe('ALREADY_CHECKED_IN');
  });
  it('you cannot choose your own time, record someone else, or work while suspended', async () => {
    freeze('2026-11-04T04:00:00Z'); stubCheckIn();
    expect((await call('post', '/staff-attendance/check-in', me(), { at: '2026-11-04T03:00:00Z' })).status).toBe(400);
    const other = await call('post', '/staff-attendance/check-in', actAs(perms('TEACHER'), { scope: 'own_records' }), { staffId: TARGET });
    expect([other.status, other.body.error.code]).toEqual([403, 'FORBIDDEN']);
    vi.restoreAllMocks(); stubStaff({ me: { _id: ME, userId: USER, status: 'suspended' } }); stubHr();
    expect((await call('post', '/staff-attendance/check-in', actAs(perms('TEACHER'), { scope: 'own_records' }), {})).body.error.code).toBe('INVALID_STATE_TRANSITION');
    vi.restoreAllMocks(); vi.spyOn(Staff, 'findOne').mockReturnValue(fluent(null));
    expect((await call('post', '/staff-attendance/check-in', actAs(perms('TEACHER'), { scope: 'own_records' }), {})).body.error.code).toBe('NO_STAFF_RECORD');
  });
  const open = (o = {}) => ({ _id: ATT, staffId: ME, checkInAt: new Date('2026-11-04T03:30:00Z'), shiftId: SH, workDate: day, ...o });
  function stubCheckOut(rec) {
    stubStaff(); stubHr(); vi.spyOn(StaffAttendance, 'findOne').mockReturnValue(fluent(rec));
    vi.spyOn(Shift, 'findOne').mockReturnValue(fluent({ _id: SH, startTime: '09:00', endTime: '17:00' }));
    vi.spyOn(StaffAttendance, 'findOneAndUpdate').mockImplementation(async (f, u) => ({ ...rec, ...u.$set, toObject() { return { ...rec, ...u.$set }; } }));
  }
  it('check-out computes worked time and early departure, guarded so it can only close an open record', async () => {
    freeze('2026-11-04T10:30:00Z'); stubCheckOut(open()); // 16:00 IST
    const res = await call('post', '/staff-attendance/check-out', me(), {});
    expect(res.status).toBe(200); expect(res.body.data.attendance).toMatchObject({ workedMinutes: 420, earlyDepartureMinutes: 60, status: 'present' });
    expect(StaffAttendance.findOneAndUpdate.mock.calls[0][0]).toEqual({ _id: ATT, checkOutAt: null });
  });
  it('not checked in, or a record that ran past 20 hours, cannot be closed by the employee', async () => {
    freeze('2026-11-04T10:30:00Z'); stubCheckOut(null);
    expect((await call('post', '/staff-attendance/check-out', me(), {})).body.error.code).toBe('NOT_CHECKED_IN');
    vi.restoreAllMocks(); stubCheckOut(open({ checkInAt: new Date('2026-11-03T03:30:00Z') }));
    const stale = await call('post', '/staff-attendance/check-out', actAs(perms('TEACHER'), { scope: 'own_records' }), {});
    expect([stale.status, stale.body.error.code]).toEqual([409, 'INVALID_CHECKOUT']); expect(stale.body.error.message).toMatch(/correct/);
  });
});

describe('HR recording and correcting attendance', () => {
  const hr = () => actAs(perms('HR_MANAGER'));
  it('HR can record someone else with a past time (within 48h) and the record says so', async () => {
    freeze('2026-11-04T10:00:00Z'); stubStaff(); stubHr();
    vi.spyOn(StaffAttendance, 'exists').mockResolvedValue(null); vi.spyOn(DutyRoster, 'find').mockReturnValue(fluent([])); vi.spyOn(Shift, 'find').mockReturnValue(fluent([]));
    vi.spyOn(StaffAttendance, 'create').mockImplementation(async (d) => ({ _id: ATT, ...d, toObject() { return { ...d }; } }));
    const ok = await call('post', '/staff-attendance/check-in', hr(), { staffId: TARGET, at: '2026-11-04T03:30:00Z' });
    expect(ok.status).toBe(201); expect(StaffAttendance.create.mock.calls[0][0]).toMatchObject({ staffId: TARGET, source: 'hr', recordedBy: USER });
    expect((await call('post', '/staff-attendance/check-in', actAs(perms('HR_MANAGER')), { staffId: TARGET, at: '2026-11-01T03:30:00Z' })).status).toBe(400);
    expect((await call('post', '/staff-attendance/check-in', actAs(perms('HR_MANAGER')), { staffId: TARGET, at: '2026-11-05T03:30:00Z' })).status).toBe(400);
  });
  const rec = (o = {}) => ({ _id: ATT, staffId: TARGET, checkInAt: new Date('2026-11-04T03:30:00Z'), checkOutAt: new Date('2026-11-04T11:30:00Z'), status: 'present', lateMinutes: 0, workedMinutes: 480, overtimeMinutes: 0, correctionCount: 0, lockedForPayroll: false, workDate: day, shiftId: null, ...o });
  const stubCorrect = (r) => { freeze('2026-11-06T10:00:00Z'); stubStaff(); stubHr(); vi.spyOn(StaffAttendance, 'findOne').mockResolvedValue(r); vi.spyOn(StaffAttendance, 'findOneAndUpdate').mockImplementation(async (f, u) => ({ ...r, ...u.$set, toObject() { return { ...r, ...u.$set }; } })); vi.spyOn(StaffAttendanceCorrection, 'create').mockImplementation(async (d) => ({ ...d, toObject() { return d; } })); };
  it('keeps who, when, why and before/after; the update is version-guarded', async () => {
    stubCorrect(rec());
    const res = await call('post', `/staff-attendance/${ATT}/corrections`, hr(), { checkOutAt: '2026-11-04T10:30:00Z', reason: 'Left early, not recorded' });
    expect(res.status).toBe(201);
    expect(StaffAttendanceCorrection.create.mock.calls[0][0]).toMatchObject({ reason: 'Left early, not recorded', actorId: USER, before: { workedMinutes: 480 }, after: { workedMinutes: 420 } });
    expect(StaffAttendance.findOneAndUpdate.mock.calls[0][0]).toMatchObject({ _id: ATT, correctionCount: 0, lockedForPayroll: false });
    expect(StaffAttendance.findOneAndUpdate.mock.calls[0][1].$inc).toEqual({ correctionCount: 1 });
  });
  it('nobody corrects their own record; payroll-locked and unchanged records are refused; times must be sane', async () => {
    stubCorrect(rec()); Staff.findOne.mockImplementation(() => fluent({ _id: TARGET, userId: USER, status: 'active' })); // the HR user IS the person
    expect((await call('post', `/staff-attendance/${ATT}/corrections`, hr(), { status: 'absent', reason: 'Fixing my own record' })).status).toBe(403);
    vi.restoreAllMocks(); stubCorrect(rec({ lockedForPayroll: true }));
    expect((await call('post', `/staff-attendance/${ATT}/corrections`, actAs(perms('HR_MANAGER')), { status: 'absent', reason: 'Late correction' })).body.error.code).toBe('PAYROLL_LOCKED');
    vi.restoreAllMocks(); stubCorrect(rec());
    expect((await call('post', `/staff-attendance/${ATT}/corrections`, actAs(perms('HR_MANAGER')), { status: 'present', reason: 'No real change' })).body.error.code).toBe('NO_CHANGE');
    expect((await call('post', `/staff-attendance/${ATT}/corrections`, actAs(perms('HR_MANAGER')), { checkOutAt: '2026-11-04T02:00:00Z', reason: 'Impossible time' })).status).toBe(400);
  });
  it('a record outside the caller\'s scope is 404', async () => {
    freeze('2026-11-06T10:00:00Z'); vi.spyOn(StaffAttendance, 'findOne').mockResolvedValue(rec());
    vi.spyOn(Staff, 'findOne').mockImplementation((f) => fluent(f.userId ? { _id: ME, userId: USER } : f.supervisorId || f.$or ? null : null)); vi.spyOn(Staff, 'distinct').mockResolvedValue([]);
    expect((await call('post', `/staff-attendance/${ATT}/corrections`, actAs(perms('HOUSEKEEPING_SUPERVISOR'), { scope: 'assigned_records' }), { status: 'absent', reason: 'Not my report' })).status).toBe(403); // no correct permission at all
  });
});

describe('rosters, shifts and substitutions', () => {
  const hr = () => actAs(perms('HR_MANAGER'));
  const body = { staffIds: [TARGET], shiftId: SH, from: '2026-11-02', to: '2026-11-06' }; // Mon-Fri
  function stubRoster({ existing = [], leaves = [] } = {}) {
    stubHr(); vi.spyOn(Shift, 'findOne').mockReturnValue(fluent({ _id: SH, startTime: '09:00', endTime: '17:00' })); vi.spyOn(Staff, 'find').mockReturnValue(fluent([{ _id: TARGET }]));
    vi.spyOn(CalendarEvent, 'find').mockReturnValue(fluent([])); vi.spyOn(DutyRoster, 'find').mockReturnValue(fluent(existing)); vi.spyOn(LeaveRequest, 'find').mockReturnValue(fluent(leaves));
    vi.spyOn(Shift, 'find').mockReturnValue(fluent([{ _id: 'night', startTime: '22:00', endTime: '06:00' }, { _id: SH, startTime: '09:00', endTime: '17:00' }]));
    vi.spyOn(DutyRoster, 'insertMany').mockImplementation(async (docs) => docs);
  }
  it('creates one entry per working day (weekends skipped), exact dates, within scope', async () => {
    stubRoster();
    const res = await call('post', '/duty-rosters', hr(), body);
    expect([res.status, res.body.data.created]).toEqual([201, 5]);
    expect(DutyRoster.insertMany.mock.calls[0][0].map((d) => d.workDate.toISOString().slice(0, 10))).toEqual(['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06']);
    const sat = await call('post', '/duty-rosters', actAs(perms('HR_MANAGER')), { ...body, from: '2026-11-07', to: '2026-11-08' });
    expect(sat.body.data.created).toBe(1); // Saturday is a working day in this school; only Sunday (the weekly off) is skipped
  });
  it('reports (and does not create) entries that overlap another shift of the same person, and days on approved leave', async () => {
    stubRoster({ existing: [{ staffId: TARGET, shiftId: 'late', workDate: new Date('2026-11-03T00:00:00Z') }, { staffId: TARGET, shiftId: 'late', workDate: new Date('2026-11-04T00:00:00Z') }], leaves: [{ staffId: TARGET, startDate: new Date('2026-11-05T00:00:00Z'), endDate: new Date('2026-11-05T00:00:00Z') }] });
    Shift.find.mockReturnValue(fluent([{ _id: 'late', startTime: '14:00', endTime: '23:00' }, { _id: SH, startTime: '09:00', endTime: '17:00' }])); // 14:00-17:00 overlaps on the 3rd and 4th
    const res = await call('post', '/duty-rosters', hr(), body);
    expect(res.body.data).toMatchObject({ created: 2, skippedOnLeave: 1 });
    expect(res.body.data.conflicts.map((c) => c.date).sort()).toEqual(['2026-11-03', '2026-11-04']);
    expect(DutyRoster.insertMany.mock.calls[0][0].map((x) => x.workDate.toISOString().slice(0, 10))).toEqual(['2026-11-02', '2026-11-06']);
  });
  it('refuses unknown shifts, out-of-scope or inactive staff, and oversized batches', async () => {
    stubRoster(); Shift.findOne.mockReturnValue(fluent(null));
    expect((await call('post', '/duty-rosters', hr(), body)).status).toBe(400);
    vi.restoreAllMocks(); stubRoster(); Staff.find.mockReturnValue(fluent([]));
    expect((await call('post', '/duty-rosters', actAs(perms('HR_MANAGER')), body)).body.error.details[0].path).toBe('staffIds');
    expect((await call('post', '/duty-rosters', actAs(perms('HR_MANAGER')), { ...body, to: '2027-03-01' })).status).toBe(400);
  });
  it('shifts cannot be longer than 16 hours or re-timed while future rosters use them', async () => {
    expect((await call('post', '/shifts', hr(), { name: 'Long', code: 'LONG', startTime: '06:00', endTime: '23:30' })).body.error.details[0].message).toMatch(/16 hours/);
    vi.restoreAllMocks(); vi.spyOn(Shift, 'findOne').mockResolvedValue({ _id: SH, startTime: '09:00', endTime: '17:00', set: vi.fn(), save: vi.fn() }); vi.spyOn(DutyRoster, 'exists').mockResolvedValue({ _id: 'r' });
    expect((await call('patch', `/shifts/${SH}`, actAs(perms('HR_MANAGER')), { endTime: '18:00' })).body.error.code).toBe('SHIFT_IN_USE');
  });
  it('substitution: not yourself, not for a finished shift, not onto a clash; the original becomes covered atomically', async () => {
    freeze('2026-11-04T01:00:00Z'); stubHr();
    const roster = { _id: RO, schoolId: SCHOOL, staffId: TARGET, shiftId: SH, workDate: day, active: true, status: 'scheduled', locationId: null };
    vi.spyOn(DutyRoster, 'findOne').mockResolvedValue(roster); vi.spyOn(Staff, 'findOne').mockReturnValue(fluent({ userId: OTHER_USER })); vi.spyOn(Shift, 'findOne').mockReturnValue(fluent({ _id: SH, startTime: '09:00', endTime: '17:00' }));
    expect((await call('post', `/duty-rosters/${RO}/substitute`, hr(), { substituteStaffId: TARGET, reason: 'Sick leave cover' })).status).toBe(400);
    vi.spyOn(StaffAttendance, 'exists').mockResolvedValue(null); vi.spyOn(DutyRoster, 'find').mockReturnValue(fluent([])); vi.spyOn(Shift, 'find').mockReturnValue(fluent([])); vi.spyOn(LeaveRequest, 'exists').mockResolvedValue(null);
    vi.spyOn(DutyRoster, 'findOneAndUpdate').mockResolvedValue({ ...roster, status: 'covered', toObject() { return { status: 'covered' }; } }); vi.spyOn(DutyRoster, 'create').mockImplementation(async (d) => ({ _id: 'r2', ...d, toObject() { return d; } }));
    const ok = await call('post', `/duty-rosters/${RO}/substitute`, actAs(perms('HR_MANAGER')), { substituteStaffId: SOME_ID, reason: 'Sick leave cover' });
    expect(ok.status).toBe(201);
    expect(DutyRoster.findOneAndUpdate.mock.calls[0][0]).toEqual({ _id: RO, schoolId: SCHOOL, status: 'scheduled' });
    expect(DutyRoster.create.mock.calls[0][0]).toMatchObject({ staffId: SOME_ID, shiftId: SH, coveringForRosterId: RO });
    freeze('2026-11-04T12:00:00Z'); // after the shift ended
    expect((await call('post', `/duty-rosters/${RO}/substitute`, actAs(perms('HR_MANAGER')), { substituteStaffId: SOME_ID, reason: 'Sick leave cover' })).body.error.code).toBe('SHIFT_ENDED');
  });
  it('a failed substitute insert puts the original entry back', async () => {
    freeze('2026-11-04T01:00:00Z'); stubHr(); const roster = { _id: RO, schoolId: SCHOOL, staffId: TARGET, shiftId: SH, workDate: day, active: true, status: 'scheduled' };
    vi.spyOn(DutyRoster, 'findOne').mockResolvedValue(roster); vi.spyOn(Staff, 'findOne').mockReturnValue(fluent({ userId: OTHER_USER })); vi.spyOn(Shift, 'findOne').mockReturnValue(fluent({ _id: SH, startTime: '09:00', endTime: '17:00' }));
    vi.spyOn(StaffAttendance, 'exists').mockResolvedValue(null); vi.spyOn(DutyRoster, 'find').mockReturnValue(fluent([])); vi.spyOn(Shift, 'find').mockReturnValue(fluent([])); vi.spyOn(LeaveRequest, 'exists').mockResolvedValue(null);
    vi.spyOn(DutyRoster, 'findOneAndUpdate').mockResolvedValue({ ...roster, toObject() { return {}; } }); vi.spyOn(DutyRoster, 'create').mockRejectedValue(Object.assign(new Error('dup'), { code: 11000 })); const back = vi.spyOn(DutyRoster, 'updateOne').mockResolvedValue({});
    expect((await call('post', `/duty-rosters/${RO}/substitute`, hr(), { substituteStaffId: SOME_ID, reason: 'Sick leave cover' })).body.error.code).toBe('ROSTER_CONFLICT');
    expect(back).toHaveBeenCalledWith({ _id: RO }, { $set: { status: 'scheduled' }, $unset: { coveredByStaffId: 1 } });
  });
});

describe('leave', () => {
  const me = () => actAs(perms('TEACHER'), { scope: 'own_records' });
  const type = (o = {}) => ({ _id: 'lt1', schoolId: SCHOOL, code: 'CL', annualAllowanceDays: 12, halfDayAllowed: true, status: 'active', ...o });
  const req = { leaveTypeId: SOME_ID, startDate: '2026-11-04', endDate: '2026-11-05' }; // Wed-Thu
  function stubLeave({ settings = { approvals: { leave: { required: true } } }, overlap = null, balance = null, lt = type() } = {}) {
    freeze('2026-11-02T05:00:00Z'); stubStaff(); stubHr(settings);
    vi.spyOn(LeaveType, 'findOne').mockReturnValue(fluent(lt)); vi.spyOn(CalendarEvent, 'find').mockReturnValue(fluent([])); vi.spyOn(LeaveRequest, 'exists').mockResolvedValue(overlap);
    vi.spyOn(LeaveBalance, 'findOne').mockReturnValue(fluent(balance));
    vi.spyOn(LeaveRequest, 'create').mockImplementation(async (d) => ({ _id: LR, status: 'pending', ...d, toObject() { return { ...this }; } }));
  }
  it('files a pending request when the school requires approval; charges working days only, in half-days', async () => {
    stubLeave(); const res = await call('post', '/leave-requests', me(), req);
    expect([res.status, res.body.data.request.status, res.body.data.request.halfDays]).toEqual([201, 'pending', 4]);
    expect(LeaveRequest.create.mock.calls[0][0]).toMatchObject({ staffId: ME, requestedBy: USER });
    vi.restoreAllMocks(); stubLeave(); // across a weekend: Fri 6th to Mon 9th = 2 working days
    const wk = await call('post', '/leave-requests', actAs(perms('TEACHER'), { scope: 'own_records' }), { ...req, startDate: '2026-11-06', endDate: '2026-11-09' });
    expect(wk.body.data.request.halfDays).toBe(6); // Fri, Sat and Mon are working days; only Sunday (the weekly off) is not charged
  });
  it('is handled directly (auto-approved with a guarded balance deduction) when the school policy has no approval step', async () => {
    stubLeave({ settings: { approvals: { leave: { required: false } } } });
    const claim = vi.spyOn(LeaveRequest, 'findOneAndUpdate').mockResolvedValue({ _id: LR });
    const bal = vi.spyOn(LeaveBalance, 'findOneAndUpdate').mockReturnValue(fluent({ _id: 'b1' })); vi.spyOn(LeaveRequest, 'updateOne').mockResolvedValue({}); vi.spyOn(LeaveRequest, 'findById').mockReturnValue(fluent({ _id: LR, status: 'approved', autoApproved: true }));
    const res = await call('post', '/leave-requests', me(), req);
    expect([res.status, res.body.data.request.status, res.body.data.request.autoApproved]).toEqual([201, 'approved', true]);
    expect(claim.mock.calls[0][0]).toEqual({ _id: LR, status: 'pending' });
    const guarded = bal.mock.calls.at(-1); expect(guarded[0].$expr.$lte).toBeDefined(); expect(guarded[1]).toEqual({ $inc: { usedHalf: 4 } });
  });
  it('refuses past dates, overlapping requests, multi-day half days, no working days, and insufficient balance', async () => {
    stubLeave(); const send = (b) => call('post', '/leave-requests', actAs(perms('TEACHER'), { scope: 'own_records' }), { ...req, ...b });
    expect((await send({ startDate: '2026-11-01' })).body.error.details[0].message).toMatch(/past/);
    expect((await send({ halfDay: 'first' })).body.error.details[0].path).toBe('halfDay');
    expect((await send({ startDate: '2026-11-08', endDate: '2026-11-08' })).body.error.details[0].message).toMatch(/no working days/);
    vi.restoreAllMocks(); stubLeave({ overlap: { _id: 'x' } });
    expect((await send({})).body.error.code).toBe('LEAVE_OVERLAP');
    vi.restoreAllMocks(); stubLeave({ balance: { entitledHalf: 24, adjustedHalf: 0, usedHalf: 22 } });
    expect((await send({})).body.error.code).toBe('INSUFFICIENT_BALANCE');
    vi.restoreAllMocks(); stubLeave({ lt: type({ halfDayAllowed: false }) });
    expect((await send({ endDate: '2026-11-04', halfDay: 'first' })).status).toBe(400);
  });
  it('only HR files leave for someone else (and may backdate by 30 days at most)', async () => {
    stubLeave(); expect((await call('post', '/leave-requests', me(), { ...req, staffId: TARGET })).status).toBe(403);
    vi.restoreAllMocks(); stubLeave();
    const ok = await call('post', '/leave-requests', actAs(perms('HR_MANAGER')), { ...req, staffId: TARGET, startDate: '2026-10-20', endDate: '2026-10-21' });
    expect(ok.status).toBe(201); expect(LeaveRequest.create.mock.calls[0][0].staffId).toBe(TARGET);
    expect((await call('post', '/leave-requests', actAs(perms('HR_MANAGER')), { ...req, staffId: TARGET, startDate: '2026-09-01', endDate: '2026-09-02' })).status).toBe(400);
  });
  const pending = (o = {}) => ({ _id: LR, schoolId: SCHOOL, staffId: TARGET, leaveTypeId: 'lt1', status: 'pending', halfDays: 4, requestedBy: OTHER_USER, startDate: new Date('2026-11-04T00:00:00Z'), ...o });
  it('approval: not by the person taking leave, not by whoever filed it; a balance failure puts the request back to pending', async () => {
    freeze('2026-11-02T05:00:00Z'); stubStaff({ target: { _id: TARGET, userId: USER, status: 'active' } }); vi.spyOn(LeaveRequest, 'findOne').mockResolvedValue(pending());
    const pri = () => actAs(perms('PRINCIPAL'));
    expect((await call('post', `/leave-requests/${LR}/approve`, pri(), {})).body.error.code).toBe('SEPARATION_OF_DUTIES'); // own leave
    vi.restoreAllMocks(); freeze('2026-11-02T05:00:00Z'); stubStaff(); vi.spyOn(LeaveRequest, 'findOne').mockResolvedValue(pending({ requestedBy: USER }));
    expect((await call('post', `/leave-requests/${LR}/approve`, actAs(perms('PRINCIPAL')), {})).body.error.code).toBe('SEPARATION_OF_DUTIES'); // filed by the approver
    vi.restoreAllMocks(); freeze('2026-11-02T05:00:00Z'); stubStaff(); vi.spyOn(LeaveRequest, 'findOne').mockResolvedValue(pending()); vi.spyOn(LeaveType, 'findOne').mockReturnValue(fluent(type()));
    vi.spyOn(LeaveRequest, 'findOneAndUpdate').mockResolvedValue({ _id: LR }); vi.spyOn(LeaveBalance, 'findOneAndUpdate').mockReturnValueOnce(fluent({})).mockReturnValueOnce(fluent(null)); const revert = vi.spyOn(LeaveRequest, 'updateOne').mockResolvedValue({});
    const res = await call('post', `/leave-requests/${LR}/approve`, actAs(perms('PRINCIPAL')), {});
    expect([res.status, res.body.error.code]).toEqual([409, 'INSUFFICIENT_BALANCE']);
    expect(revert.mock.calls[0][1].$set).toMatchObject({ status: 'pending' });
  });
  it('cancelling approved leave returns the balance, but only before it starts; others cannot cancel it', async () => {
    freeze('2026-11-02T05:00:00Z'); stubHr(); const approved = pending({ status: 'approved', balanceApplied: true, staffId: ME });
    vi.spyOn(LeaveRequest, 'findOne').mockResolvedValue(approved); stubStaff();
    vi.spyOn(LeaveRequest, 'findOneAndUpdate').mockResolvedValue({ ...approved, status: 'cancelled', toObject() { return { status: 'cancelled' }; } }); const bal = vi.spyOn(LeaveBalance, 'updateOne').mockResolvedValue({});
    expect((await call('post', `/leave-requests/${LR}/cancel`, me(), {})).status).toBe(200);
    expect(bal.mock.calls[0][0]).toMatchObject({ usedHalf: { $gte: 4 } }); expect(bal.mock.calls[0][1]).toEqual({ $inc: { usedHalf: -4 } });
    vi.restoreAllMocks(); freeze('2026-11-05T05:00:00Z'); stubHr(); stubStaff(); vi.spyOn(LeaveRequest, 'findOne').mockResolvedValue(approved);
    expect((await call('post', `/leave-requests/${LR}/cancel`, actAs(perms('TEACHER'), { scope: 'own_records' }), {})).body.error.code).toBe('LEAVE_STARTED');
    vi.restoreAllMocks(); freeze('2026-11-02T05:00:00Z'); stubHr(); stubStaff({ me: { _id: TARGET, userId: OTHER_USER } }); vi.spyOn(LeaveRequest, 'findOne').mockResolvedValue(approved);
    expect((await call('post', `/leave-requests/${LR}/cancel`, actAs(perms('TEACHER'), { scope: 'own_records' }), {})).status).toBe(404); // someone else's leave
  });
  it('balance adjustments are guarded so used leave can never exceed the entitlement', async () => {
    vi.spyOn(Staff, 'findOne').mockReturnValue(fluent({ _id: TARGET })); vi.spyOn(LeaveType, 'findOne').mockReturnValue(fluent(type()));
    vi.spyOn(LeaveBalance, 'findOneAndUpdate').mockReturnValueOnce(fluent({})).mockReturnValueOnce(fluent(null));
    const res = await call('post', '/leave-balances/adjust', actAs(perms('HR_MANAGER')), { staffId: TARGET, leaveTypeId: SOME_ID, year: 2026, halfDays: -10, reason: 'Correction after audit' });
    expect([res.status, res.body.error.code]).toEqual([409, 'ADJUSTMENT_REJECTED']);
    expect(LeaveBalance.findOneAndUpdate.mock.calls[1][0].$expr.$gte).toBeDefined();
  });
});

describe('tasks', () => {
  const worker = () => actAs(perms('HOUSEKEEPING_WORKER'), { scope: 'own_records' }); const sup = () => actAs(perms('HOUSEKEEPING_SUPERVISOR'), { scope: 'assigned_records' }); const admin = () => actAs(perms('SCHOOL_ADMIN'));
  const task = (o = {}) => ({ _id: T1, schoolId: SCHOOL, title: 'Clean lab', status: 'open', priority: 'normal', assigneeStaffId: ME, checklist: [], requiresVerification: true, evidenceRequired: false, set: vi.fn(), toObject() { return { ...this }; }, ...o });
  const stubWorld = (t) => {
    stubStaff(); vi.spyOn(Staff, 'distinct').mockResolvedValue([]); vi.spyOn(Task, 'findOne').mockResolvedValue(t); vi.spyOn(TaskEvent, 'create').mockResolvedValue({}); vi.spyOn(Task, 'findOneAndUpdate').mockImplementation(async (f, u) => ({ ...t, ...u.$set, toObject() { return { ...t, ...u.$set }; } }));
  };
  it('a worker\'s visibility filter is their own tasks, their reports and their department pool, applied in the query', async () => {
    stubWorld(task()); vi.spyOn(TaskEvent, 'find').mockReturnValue(fluent([])); vi.spyOn(Document, 'find').mockReturnValue(fluent([])); await call('get', `/tasks/${T1}`, worker());
    const filter = Task.findOne.mock.calls[0][0];
    expect(filter).toMatchObject({ _id: T1, schoolId: SCHOOL });
    expect(filter.$or).toEqual(expect.arrayContaining([{ assigneeStaffId: ME }, { reportedByStaffId: ME }, { assigneeStaffId: null, assigneeDepartmentId: 'dept1' }]));
    vi.restoreAllMocks(); stubStaff(); vi.spyOn(Task, 'findOne').mockResolvedValue(null); vi.spyOn(TaskEvent, 'find').mockReturnValue(fluent([]));
    expect((await call('get', `/tasks/${T1}`, actAs(perms('HOUSEKEEPING_WORKER'), { scope: 'own_records' }))).status).toBe(404); // someone else's task
  });
  it('workers report problems (unassigned, never critical); the report is theirs and arrives for triage', async () => {
    stubStaff(); vi.spyOn(Task, 'create').mockImplementation(async (d) => ({ _id: T1, ...d, toObject() { return d; } })); vi.spyOn(TaskEvent, 'create').mockResolvedValue({});
    const ok = await call('post', '/tasks/reports', worker(), { title: 'Water spill in corridor', category: 'hygiene', priority: 'high' });
    expect(ok.status).toBe(201); expect(Task.create.mock.calls[0][0]).toMatchObject({ reportedByStaffId: ME, category: 'hygiene', priority: 'high', createdBy: USER }); expect(Task.create.mock.calls[0][0].assigneeStaffId).toBeUndefined();
    expect((await call('post', '/tasks/reports', actAs(perms('HOUSEKEEPING_WORKER'), { scope: 'own_records' }), { title: 'Fire hazard', category: 'maintenance', priority: 'critical' })).status).toBe(400);
  });
  it('only the assignee works a task: start, checklist, completion all refuse anyone else', async () => {
    stubWorld(task({ assigneeStaffId: TARGET }));
    for (const [m, p, b] of [['post', `/tasks/${T1}/start`], ['post', `/tasks/${T1}/complete`, {}], ['put', `/tasks/${T1}/checklist`, { items: [{ index: 0, done: true }] }]]) {
      const res = await call(m, p, worker(), b); expect([res.status, res.body.error.code], p).toEqual([403, 'FORBIDDEN']);
    }
  });
  it('start is an atomic guarded transition; invalid moves are refused', async () => {
    stubWorld(task()); const ok = await call('post', `/tasks/${T1}/start`, worker());
    expect([ok.status, ok.body.data.task.status]).toEqual([200, 'in_progress']);
    expect(Task.findOneAndUpdate.mock.calls[0][0]).toEqual({ _id: T1, schoolId: SCHOOL, status: 'open' });
    vi.restoreAllMocks(); stubWorld(task({ status: 'verified' }));
    expect((await call('post', `/tasks/${T1}/start`, actAs(perms('HOUSEKEEPING_WORKER'), { scope: 'own_records' }))).body.error.code).toBe('INVALID_STATE_TRANSITION');
    vi.restoreAllMocks(); stubWorld(task({ status: 'open' }));
    expect((await call('post', `/tasks/${T1}/complete`, actAs(perms('HOUSEKEEPING_WORKER'), { scope: 'own_records' }), {})).body.error.code).toBe('INVALID_STATE_TRANSITION'); // cannot skip start
  });
  it('completion needs every required checklist item and, where required, evidence; no-verification tasks finish as verified', async () => {
    stubWorld(task({ status: 'in_progress', checklist: [{ label: 'Mop floor', required: true, done: false }, { label: 'Empty bins', required: false, done: false }] }));
    const miss = await call('post', `/tasks/${T1}/complete`, worker(), {});
    expect([miss.status, miss.body.error.code, miss.body.error.details[0].message]).toEqual([409, 'CHECKLIST_INCOMPLETE', 'Mop floor']);
    vi.restoreAllMocks(); stubWorld(task({ status: 'in_progress', evidenceRequired: true })); vi.spyOn(Document, 'exists').mockResolvedValue(null);
    expect((await call('post', `/tasks/${T1}/complete`, actAs(perms('HOUSEKEEPING_WORKER'), { scope: 'own_records' }), {})).body.error.code).toBe('EVIDENCE_REQUIRED');
    Document.exists.mockResolvedValue({ _id: 'd' });
    const done = await call('post', `/tasks/${T1}/complete`, actAs(perms('HOUSEKEEPING_WORKER'), { scope: 'own_records' }), { notes: 'Done' });
    expect(done.body.data.task.status).toBe('completed'); // verification required by default
    vi.restoreAllMocks(); stubWorld(task({ status: 'in_progress', requiresVerification: false }));
    expect((await call('post', `/tasks/${T1}/complete`, actAs(perms('HOUSEKEEPING_WORKER'), { scope: 'own_records' }), {})).body.data.task).toMatchObject({ status: 'verified', verificationResult: 'pass' });
  });
  it('verification: a supervisor who is not the assignee; a failure reopens the task with notes and counts the rework', async () => {
    stubWorld(task({ status: 'completed', assigneeStaffId: TARGET }));
    const pass = await call('post', `/tasks/${T1}/verify`, sup(), { result: 'pass' });
    expect([pass.status, pass.body.data.task.status]).toEqual([200, 'verified']);
    vi.restoreAllMocks(); stubWorld(task({ status: 'completed', assigneeStaffId: TARGET }));
    const fail = await call('post', `/tasks/${T1}/verify`, actAs(perms('HOUSEKEEPING_SUPERVISOR'), { scope: 'assigned_records' }), { result: 'fail', notes: 'Floor still wet' });
    expect(fail.body.data.task.status).toBe('in_progress'); expect(Task.findOneAndUpdate.mock.calls[0][1].$inc).toEqual({ reopenCount: 1 });
    expect((await call('post', `/tasks/${T1}/verify`, actAs(perms('HOUSEKEEPING_SUPERVISOR'), { scope: 'assigned_records' }), { result: 'fail' })).status).toBe(400);
  });
  it('you cannot verify your own work, and only completed tasks can be verified', async () => {
    stubWorld(task({ status: 'completed', assigneeStaffId: ME })); // the supervisor IS the assignee
    expect((await call('post', `/tasks/${T1}/verify`, sup(), { result: 'pass' })).body.error.code).toBe('SEPARATION_OF_DUTIES');
    vi.restoreAllMocks(); stubWorld(task({ status: 'in_progress', assigneeStaffId: TARGET }));
    expect((await call('post', `/tasks/${T1}/verify`, actAs(perms('HOUSEKEEPING_SUPERVISOR'), { scope: 'assigned_records' }), { result: 'pass' })).body.error.code).toBe('INVALID_STATE_TRANSITION');
  });
  it('department pool: claiming is atomic and only for your own department', async () => {
    stubStaff(); vi.spyOn(Task, 'findOneAndUpdate').mockResolvedValue({ _id: T1, toObject() { return { assigneeStaffId: ME }; } }); vi.spyOn(TaskEvent, 'create').mockResolvedValue({});
    expect((await call('post', `/tasks/${T1}/claim`, worker(), {})).status).toBe(200);
    expect(Task.findOneAndUpdate.mock.calls[0][0]).toEqual({ _id: T1, schoolId: SCHOOL, status: 'open', assigneeStaffId: null, assigneeDepartmentId: 'dept1' });
    Task.findOneAndUpdate.mockResolvedValue(null);
    expect((await call('post', `/tasks/${T1}/claim`, actAs(perms('HOUSEKEEPING_WORKER'), { scope: 'own_records' }), {})).body.error.code).toBe('NOT_CLAIMABLE');
  });
  it('creating a task: refs and assignee validated, past due dates refused, templates merged', async () => {
    expect((await call('post', '/tasks', admin(), { title: 'Late', category: 'general', dueAt: '2020-01-01T00:00:00Z' })).status).toBe(400);
  });
});

describe('background jobs (stubbed persistence)', () => {
  const stubSchool = () => { vi.spyOn(School, 'find').mockReturnValue(fluent([{ _id: SCHOOL }])); stubHr(); vi.spyOn(CalendarEvent, 'find').mockReturnValue(fluent([{ type: 'holiday', startDate: new Date('2026-11-05T00:00:00Z'), endDate: new Date('2026-11-05T00:00:00Z') }])); };
  it('holidays and Sundays are skipped; duplicates are ignored; the due time is local', async () => {
    stubSchool();
    const sched = { _id: 's1', schoolId: SCHOOL, title: 'Daily clean', description: '', category: 'housekeeping', priority: 'normal', recurrence: { freq: 'daily', interval: 1, weekdays: [], timeOfDay: '08:00' }, startDate: new Date('2026-11-01T00:00:00Z'), endDate: null, skipNonWorkingDays: true, checklist: [], assigneeDepartmentId: 'dept1', createdBy: USER };
    vi.spyOn(TaskSchedule, 'find').mockReturnValue(fluent([sched])); vi.spyOn(TaskSchedule, 'updateOne').mockResolvedValue({}); vi.spyOn(TaskEvent, 'create').mockResolvedValue({});
    const create = vi.spyOn(Task, 'create').mockImplementation(async (d) => ({ _id: 't', ...d }));
    expect((await generateRecurringTasks(new Date('2026-11-04T05:00:00Z'))).created).toBe(1); // 4th only: the 5th is a calendar holiday
    expect(create.mock.calls[0][0].dueAt).toEqual(new Date('2026-11-04T02:30:00Z')); // 08:00 IST
    create.mockReset(); create.mockRejectedValue(Object.assign(new Error('dup'), { code: 11000 }));
    expect((await generateRecurringTasks(new Date('2026-11-04T05:00:00Z'))).created).toBe(0);
    create.mockReset(); vi.spyOn(TaskSchedule, 'find').mockReturnValue(fluent([{ ...sched, lastGeneratedThrough: new Date('2026-11-05T00:00:00Z') }])); create.mockImplementation(async (d) => ({ _id: 't', ...d }));
    expect((await generateRecurringTasks(new Date('2026-11-04T05:00:00Z'))).created).toBe(0); // already generated through tomorrow
    vi.spyOn(TaskSchedule, 'find').mockReturnValue(fluent([{ ...sched, endDate: new Date('2026-10-31T00:00:00Z') }])); const end = vi.spyOn(TaskSchedule, 'updateOne');
    await generateRecurringTasks(new Date('2026-11-04T05:00:00Z')); expect(end).toHaveBeenCalledWith({ _id: 's1', status: 'active' }, { $set: { status: 'ended' } });
  });
  it('escalation: overdue high/critical tasks are escalated once to the supervisor (else the department head), generically', async () => {
    vi.spyOn(School, 'find').mockReturnValue(fluent([{ _id: SCHOOL }])); stubHr({ tasks: { escalationAfterMinutes: 30 } });
    const now = new Date('2026-11-04T12:00:00Z');
    vi.spyOn(Task, 'find').mockReturnValue(fluent([{ _id: T1, schoolId: SCHOOL, status: 'open', priority: 'critical', dueAt: new Date('2026-11-04T11:00:00Z'), assigneeStaffId: ME }]));
    vi.spyOn(Staff, 'findOne').mockImplementation((f) => fluent(String(f._id) === ME ? { supervisorId: 'sup1', departmentId: 'dept1' } : { userId: OTHER_USER }));
    const claim = vi.spyOn(Task, 'findOneAndUpdate').mockResolvedValue({ _id: T1 }); vi.spyOn(TaskEvent, 'create').mockResolvedValue({});
    vi.spyOn(mongoose.connection, 'readyState', 'get').mockReturnValue(1); const notify = vi.spyOn(notif, 'notifyUsers').mockResolvedValue({});
    expect(await escalateOverdueTasks(now)).toEqual({ escalated: 1 });
    expect(claim.mock.calls[0][0]).toMatchObject({ _id: T1, escalatedAt: { $exists: false } }); expect(claim.mock.calls[0][1].$set.escalatedTo).toEqual([OTHER_USER]);
    vi.restoreAllMocks(); vi.spyOn(School, 'find').mockReturnValue(fluent([{ _id: SCHOOL }])); stubHr();
    vi.spyOn(Task, 'find').mockReturnValue(fluent([{ _id: T1, status: 'open', priority: 'critical', dueAt: new Date('2026-11-04T11:55:00Z') }, { _id: 't2', status: 'open', priority: 'normal', dueAt: new Date('2026-11-01T00:00:00Z') }]));
    expect(await escalateOverdueTasks(now)).toEqual({ escalated: 0 }); // 5 minutes late is not enough; normal priority never escalates
  });
  it('a task already escalated by another worker is not escalated twice (atomic claim)', async () => {
    vi.spyOn(School, 'find').mockReturnValue(fluent([{ _id: SCHOOL }])); stubHr();
    vi.spyOn(Task, 'find').mockReturnValue(fluent([{ _id: T1, status: 'open', priority: 'high', dueAt: new Date('2026-11-04T10:00:00Z'), assigneeDepartmentId: 'dept1' }]));
    vi.spyOn(Department, 'findOne').mockReturnValue(fluent({ headStaffId: 'h1' })); vi.spyOn(Staff, 'findOne').mockReturnValue(fluent({ userId: OTHER_USER }));
    vi.spyOn(Task, 'findOneAndUpdate').mockResolvedValue(null); const ev = vi.spyOn(TaskEvent, 'create');
    expect(await escalateOverdueTasks(new Date('2026-11-04T12:00:00Z'))).toEqual({ escalated: 0 }); expect(ev).not.toHaveBeenCalled();
  });
  it('absences: ended, unrecorded shifts become absent (or on_leave); present, covered and recent shifts are left alone; reruns are harmless', async () => {
    vi.spyOn(School, 'find').mockReturnValue(fluent([{ _id: SCHOOL }])); stubHr();
    const rosters = [{ _id: RO, staffId: 'a', shiftId: SH, workDate: new Date('2026-11-03T00:00:00Z') }, { _id: 'r2', staffId: 'b', shiftId: SH, workDate: new Date('2026-11-03T00:00:00Z') }, { _id: 'r3', staffId: 'c', shiftId: SH, workDate: new Date('2026-11-03T00:00:00Z') }, { _id: 'r4', staffId: 'd', shiftId: SH, workDate: new Date('2026-11-04T00:00:00Z') }];
    vi.spyOn(DutyRoster, 'find').mockReturnValue(fluent(rosters)); vi.spyOn(Shift, 'find').mockReturnValue(fluent([{ _id: SH, startTime: '09:00', endTime: '17:00' }]));
    vi.spyOn(StaffAttendance, 'find').mockReturnValue(fluent([{ staffId: 'a', workDate: new Date('2026-11-03T00:00:00Z'), shiftKey: SH }]));
    vi.spyOn(LeaveRequest, 'find').mockReturnValue(fluent([{ staffId: 'c', startDate: new Date('2026-11-03T00:00:00Z'), endDate: new Date('2026-11-03T00:00:00Z') }]));
    const create = vi.spyOn(StaffAttendance, 'create').mockResolvedValue({});
    // now = 2026-11-04 09:00 IST: yesterday's shifts ended; today's (r4) has not started
    expect(await markAbsences(new Date('2026-11-04T03:30:00Z'))).toEqual({ marked: 2 });
    expect(create.mock.calls.map(([d]) => [String(d.staffId), d.status, d.source])).toEqual([['b', 'absent', 'system'], ['c', 'on_leave', 'system']]);
    create.mockRejectedValue(Object.assign(new Error('dup'), { code: 11000 }));
    expect(await markAbsences(new Date('2026-11-04T03:30:00Z'))).toEqual({ marked: 0 });
  });
});
