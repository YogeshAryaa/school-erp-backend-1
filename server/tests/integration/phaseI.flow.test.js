// REQUIRES a real MongoDB: TEST_MONGODB_URI=mongodb://localhost:27017/erp_test npm test
// Skipped when TEST_MONGODB_URI is unset. NOT executed in the build environment (no MongoDB available).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../../src/app.js';
import { School } from '../../src/modules/schools/model.js';
import { User } from '../../src/modules/users/model.js';
import { Role } from '../../src/modules/roles/model.js';
import { RoleAssignment } from '../../src/modules/roles/assignment.model.js';
import { Task } from '../../src/modules/tasks/model.js';
import { StaffAttendance, DutyRoster } from '../../src/modules/hr/model.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { hashPassword } from '../../src/shared/utils/crypto.js';
import { generateRecurringTasks, escalateOverdueTasks } from '../../src/modules/tasks/schedule.service.js';
import { markAbsences } from '../../src/modules/hr/attendance.service.js';
import { localDateString } from '../../src/shared/utils/dates.js';

const URI = process.env.TEST_MONGODB_URI;
const PW = 'Correct-horse-9';
const TZ = 'Asia/Kolkata';
const api = (p) => `/api/v1${p}`;
const hhmm = (d) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);

describe.skipIf(!URI)('Phase I against MongoDB', () => {
  let school, admin, hr, principal, teacher, worker, supervisor, staff = {}, today;
  const as = (t) => ({
    get: (p) => request(app).get(api(p)).set('authorization', t), post: (p, b) => request(app).post(api(p)).set('authorization', t).send(b),
    patch: (p, b) => request(app).patch(api(p)).set('authorization', t).send(b), put: (p, b) => request(app).put(api(p)).set('authorization', t).send(b),
  });
  const login = async (email) => as(`Bearer ${(await request(app).post(api('/auth/login')).send({ identifier: email, password: PW, schoolCode: 'alpha' })).body.data.accessToken}`);

  beforeAll(async () => {
    await mongoose.connect(URI); await mongoose.connection.dropDatabase();
    await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
    school = await School.create({ name: 'alpha', code: 'alpha', timezone: TZ });
    const roles = {}; for (const t of ROLE_TEMPLATES) roles[t.key] = await Role.create({ schoolId: school._id, key: t.key, name: t.name, defaultScope: t.defaultScope, permissions: t.permissions });
    const mk = async (email, key) => { const u = await User.create({ schoolId: school._id, name: email, email, passwordHash: await hashPassword(PW) }); await RoleAssignment.create({ schoolId: school._id, userId: u._id, roleId: roles[key]._id, scope: { type: roles[key].defaultScope }, grantedBy: u._id }); return u; };
    const users = { admin: await mk('admin@alpha.in', 'SCHOOL_ADMIN'), hr: await mk('hr@alpha.in', 'HR_MANAGER'), principal: await mk('principal@alpha.in', 'PRINCIPAL'), teacher: await mk('teacher@alpha.in', 'TEACHER'), worker: await mk('worker@alpha.in', 'HOUSEKEEPING_WORKER'), supervisor: await mk('sup@alpha.in', 'HOUSEKEEPING_SUPERVISOR') };
    admin = await login('admin@alpha.in'); hr = await login('hr@alpha.in'); principal = await login('principal@alpha.in'); teacher = await login('teacher@alpha.in'); worker = await login('worker@alpha.in'); supervisor = await login('sup@alpha.in');
    await admin.patch('/school/settings', { calendar: { weeklyOffDays: [] }, hr: { overtimeEnabled: false } });
    await hr.post('/job-roles/bootstrap-defaults');
    const jobs = (await hr.get('/job-roles?limit=50')).body.data.jobRoles; const job = (c) => jobs.find((j) => j.code === c)._id;
    const dept = (await hr.post('/departments', { name: 'Housekeeping', code: 'HK' })).body.data.department;
    for (const [k, code, d] of [['teacher', 'TEACHER'], ['worker', 'HOUSEKEEPER', dept._id], ['supervisor', 'HOUSEKEEPER', dept._id]]) {
      staff[k] = (await hr.post('/staff', { firstName: k, lastName: 'S', employmentType: 'permanent', joiningDate: '2026-04-01', jobRoleId: job(code), ...(d && { departmentId: d }) })).body.data.staff;
      await hr.post(`/staff/${staff[k]._id}/link-user`, { userId: String(users[k]._id) });
    }
    await hr.patch(`/staff/${staff.worker._id}`, { supervisorId: staff.supervisor._id });
    today = localDateString(new Date(), TZ);
  });
  afterAll(async () => { await mongoose.disconnect(); });

  it('attendance: rostered check-in is flagged late from the shift start, duplicates refused, check-out computes time, corrections audited, summary rolls up', async () => {
    const start = new Date(Date.now() - 15 * 60000); if (localDateString(start, TZ) !== today) return; // skip in the 15 minutes after local midnight
    const end = new Date(start.getTime() + 8 * 3600000);
    const shift = (await hr.post('/shifts', { name: 'Test shift', code: 'TST', startTime: hhmm(start), endTime: hhmm(end) })).body.data.shift;
    const roster = await hr.post('/duty-rosters', { staffIds: [staff.teacher._id], shiftId: shift._id, from: today, to: today, skipNonWorkingDays: false });
    expect(roster.body.data.created).toBe(1);
    expect((await hr.post('/duty-rosters', { staffIds: [staff.teacher._id], shiftId: shift._id, from: today, to: today, skipNonWorkingDays: false })).body.data.alreadyScheduled).toBe(1);
    const ci = await teacher.post('/staff-attendance/check-in', {});
    expect([ci.status, ci.body.data.attendance.status, ci.body.data.attendance.lateMinutes >= 15]).toEqual([201, 'late', true]);
    expect((await teacher.post('/staff-attendance/check-in', {})).body.error.code).toBe('ALREADY_CHECKED_IN');
    expect((await teacher.get('/staff-attendance/mine')).body.data.currentlyCheckedIn).toBe(true);
    const co = await teacher.post('/staff-attendance/check-out', {});
    expect(co.status).toBe(200); expect(co.body.data.attendance.workedMinutes).toBeGreaterThanOrEqual(0); expect(co.body.data.attendance.status).toBe('half_day'); // seconds-long shift in a test
    const id = co.body.data.attendance._id;
    expect((await teacher.post(`/staff-attendance/${id}/corrections`, { status: 'present', reason: 'Was on duty all day' })).status).toBe(403);
    expect((await hr.post(`/staff-attendance/${id}/corrections`, { status: 'present', reason: 'Was on duty all day' })).status).toBe(201);
    expect((await hr.get(`/staff-attendance/${id}/corrections`)).body.data.corrections[0]).toMatchObject({ before: { status: 'half_day' }, after: { status: 'present' } });
    const sum = (await hr.get(`/staff-attendance/summary?month=${today.slice(0, 7)}`)).body.data.staff.find((s) => String(s.staffId) === staff.teacher._id);
    expect(sum.presentDays).toBe(1);
    expect((await supervisor.get('/staff-attendance')).body.data.attendance.every((a) => String(a.staffId) !== staff.teacher._id)).toBe(true); // not their report
  });

  it('scope: a supervisor sees only their direct reports; a worker sees only themselves', async () => {
    const ci = await worker.post('/staff-attendance/check-in', {}); // check-in is always for the signed-in person's own staff record
    expect([201, 409]).toContain(ci.status); // 409 only if the worker already checked in earlier in this file
    expect((await hr.post('/staff-attendance/check-in', { staffId: staff.worker._id })).status).toBe(409); // HR cannot check someone else in this way
    const seen = (await supervisor.get('/staff-attendance')).body.data.attendance;
    expect(seen.length).toBeGreaterThan(0); expect(seen.every((a) => String(a.staffId) === staff.worker._id)).toBe(true);
    expect((await worker.get('/staff-attendance')).status).toBe(403);
    expect((await worker.post('/staff-attendance/check-in', { staffId: staff.teacher._id })).status).toBe(403);
  });

  it('absence job marks missed shifts once; approved leave becomes on_leave', async () => {
    const yesterday = new Date(Date.now() - 86400000); const y = localDateString(yesterday, TZ);
    const shift = (await hr.post('/shifts', { name: 'Morning', code: 'AM', startTime: '08:00', endTime: '10:00' })).body.data.shift;
    await DutyRoster.create({ schoolId: school._id, staffId: staff.worker._id, shiftId: shift._id, workDate: new Date(`${y}T00:00:00Z`), createdBy: staff.worker._id });
    expect((await markAbsences(new Date())).marked).toBeGreaterThanOrEqual(1);
    expect((await markAbsences(new Date())).marked).toBe(0);
    expect((await StaffAttendance.findOne({ staffId: staff.worker._id, shiftKey: String(shift._id) })).status).toBe('absent');
  });

  it('leave: balances in half-days, approval separation, overlap blocked, cancel returns the balance, policy switch auto-approves', async () => {
    const type = (await hr.post('/leave-types', { code: 'CL', name: 'Casual leave', annualAllowanceDays: 2 })).body.data.leaveType;
    const d = (n) => localDateString(new Date(Date.now() + n * 86400000), TZ);
    await admin.patch('/school/settings', { approvals: { leave: { required: true } } });
    const req = await teacher.post('/leave-requests', { leaveTypeId: type._id, startDate: d(10), endDate: d(10) });
    expect([req.status, req.body.data.request.status, req.body.data.request.halfDays]).toEqual([201, 'pending', 2]);
    expect((await teacher.post('/leave-requests', { leaveTypeId: type._id, startDate: d(10), endDate: d(11) })).body.error.code).toBe('LEAVE_OVERLAP');
    expect((await teacher.post(`/leave-requests/${req.body.data.request._id}/approve`, {})).status).toBe(403);
    expect((await principal.post(`/leave-requests/${req.body.data.request._id}/approve`, {})).status).toBe(200);
    let bal = (await teacher.get('/leave-balances')).body.data.balances.find((b) => b.code === 'CL');
    expect([bal.usedHalfDays, bal.remainingHalfDays]).toEqual([2, 2]);
    const second = await teacher.post('/leave-requests', { leaveTypeId: type._id, startDate: d(20), endDate: d(22) });
    expect(second.body.error.code).toBe('INSUFFICIENT_BALANCE'); // 3 days > 1 remaining
    expect((await teacher.post(`/leave-requests/${req.body.data.request._id}/cancel`, {})).status).toBe(200);
    bal = (await teacher.get('/leave-balances')).body.data.balances.find((b) => b.code === 'CL'); expect(bal.usedHalfDays).toBe(0);
    await admin.patch('/school/settings', { approvals: { leave: { required: false } } });
    const auto = await teacher.post('/leave-requests', { leaveTypeId: type._id, startDate: d(30), endDate: d(30) });
    expect([auto.body.data.request.status, auto.body.data.request.autoApproved]).toEqual(['approved', true]);
  });

  it('tasks: assignment, worker-only execution, checklist, evidence-free completion, verification (not by the assignee), failed check reopens', async () => {
    const tpl = (await supervisor.post('/task-templates', { name: 'Clean classroom', category: 'housekeeping', checklist: [{ label: 'Sweep' }, { label: 'Mop' }, { label: 'Dust desks', required: false }] })).body.data.template;
    const due = new Date(Date.now() + 4 * 3600000).toISOString();
    const t = (await supervisor.post('/tasks', { templateId: tpl._id, dueAt: due, assigneeStaffId: staff.worker._id })).body.data.task;
    expect((await supervisor.post('/tasks', { templateId: tpl._id, dueAt: due, assigneeStaffId: staff.teacher._id })).status).toBe(404); // not their report
    expect((await worker.get('/tasks/mine')).body.data.assigned.map((x) => x._id)).toContain(t._id);
    expect((await teacher.get(`/tasks/${t._id}`)).status).toBe(404);
    expect((await teacher.post(`/tasks/${t._id}/start`, {})).status).toBe(404); // someone else's task is invisible to them, exactly as the GET above
    expect((await worker.post(`/tasks/${t._id}/complete`, {})).body.error.code).toBe('INVALID_STATE_TRANSITION');
    expect((await worker.post(`/tasks/${t._id}/start`, {})).status).toBe(200);
    expect((await worker.post(`/tasks/${t._id}/complete`, {})).body.error.code).toBe('CHECKLIST_INCOMPLETE');
    expect((await worker.put(`/tasks/${t._id}/checklist`, { items: [{ index: 0, done: true }, { index: 1, done: true }] })).status).toBe(200);
    expect((await worker.post(`/tasks/${t._id}/complete`, { notes: 'Done' })).body.data.task.status).toBe('completed');
    expect((await worker.post(`/tasks/${t._id}/verify`, { result: 'pass' })).status).toBe(403);
    expect((await supervisor.post(`/tasks/${t._id}/verify`, { result: 'fail', notes: 'Corners missed' })).body.data.task.status).toBe('in_progress');
    expect((await worker.post(`/tasks/${t._id}/complete`, {})).body.data.task.status).toBe('completed');
    expect((await supervisor.post(`/tasks/${t._id}/verify`, { result: 'pass' })).body.data.task.status).toBe('verified');
    const detail = (await supervisor.get(`/tasks/${t._id}`)).body.data;
    expect(detail.events.map((e) => e.type)).toEqual(['created', 'in_progress', 'checklist', 'completed', 'verification_failed', 'completed', 'verified']);
    expect(detail.task.reopenCount).toBe(1);
  });

  it('reports, pool claims, escalation (once) and recurring generation (idempotent, concurrent-safe)', async () => {
    const rep = await worker.post('/tasks/reports', { title: 'Water spill in corridor', category: 'hygiene', priority: 'high' });
    expect(rep.status).toBe(201); expect((await supervisor.get('/tasks?limit=50')).body.data.tasks.map((x) => x._id)).toContain(rep.body.data.task._id); // triage queue
    const pool = (await supervisor.post('/tasks', { title: 'Restock soap', category: 'housekeeping', dueAt: new Date(Date.now() + 3600000).toISOString(), assigneeDepartmentId: (await hr.get('/departments')).body.data.departments[0]._id })).body.data.task;
    const claims = await Promise.all([worker.post(`/tasks/${pool._id}/claim`, {}), (await login('sup@alpha.in')).post(`/tasks/${pool._id}/claim`, {})]);
    expect(claims.filter((c) => c.status === 200)).toHaveLength(1);
    const overdue = (await supervisor.post('/tasks', { title: 'Fix lock', category: 'maintenance', priority: 'critical', dueAt: new Date(Date.now() + 60000).toISOString(), assigneeStaffId: staff.worker._id })).body.data.task;
    await Task.updateOne({ _id: overdue._id }, { $set: { dueAt: new Date(Date.now() - 2 * 3600000) } });
    expect((await escalateOverdueTasks(new Date())).escalated).toBeGreaterThanOrEqual(1);
    expect((await escalateOverdueTasks(new Date())).escalated).toBe(0);
    expect((await supervisor.get('/tasks/overdue')).body.data.tasks.map((x) => x._id)).toContain(overdue._id);
    const sched = await supervisor.post('/task-schedules', { title: 'Daily corridor check', category: 'housekeeping', assigneeStaffId: staff.worker._id, startDate: today, recurrence: { freq: 'daily', timeOfDay: '08:00' }, skipNonWorkingDays: false });
    expect(sched.status).toBe(201);
    const runs = await Promise.all([generateRecurringTasks(new Date()), generateRecurringTasks(new Date()), generateRecurringTasks(new Date())]);
    expect(await Task.countDocuments({ scheduleId: sched.body.data.schedule._id })).toBe(2); // today and tomorrow, once each
    expect(runs.reduce((a, r) => a + r.created, 0)).toBe(2);
  });
});
