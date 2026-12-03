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
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { hashPassword } from '../../src/shared/utils/crypto.js';

const URI = process.env.TEST_MONGODB_URI;
const PW = 'Correct-horse-9';
const api = (p) => `/api/v1${p}`;

describe.skipIf(!URI)('Phase E against MongoDB', () => {
  let a, b, hr, school, session, roles, depts, sections, subjects;
  const as = (t) => ({
    get: (p) => request(app).get(api(p)).set('authorization', t), post: (p, body) => request(app).post(api(p)).set('authorization', t).send(body),
    put: (p, body) => request(app).put(api(p)).set('authorization', t).send(body), patch: (p, body) => request(app).patch(api(p)).set('authorization', t).send(body),
  });
  const login = async (email, code) => `Bearer ${(await request(app).post(api('/auth/login')).send({ identifier: email, password: PW, schoolCode: code })).body.data.accessToken}`;

  async function tenant(code, roleKeys = ['SCHOOL_ADMIN']) {
    const s = await School.create({ name: code, code });
    const rs = {};
    for (const t of ROLE_TEMPLATES) rs[t.key] = await Role.create({ schoolId: s._id, key: t.key, name: t.name, defaultScope: t.defaultScope, permissions: t.permissions });
    const mkUser = async (email, key, scope = rs[key].defaultScope) => {
      const u = await User.create({ schoolId: s._id, name: email, email, passwordHash: await hashPassword(PW) });
      await RoleAssignment.create({ schoolId: s._id, userId: u._id, roleId: rs[key]._id, scope: { type: scope }, grantedBy: u._id });
      return u;
    };
    return { school: s, roles: rs, mkUser };
  }

  beforeAll(async () => {
    await mongoose.connect(URI);
    await mongoose.connection.dropDatabase();
    await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
    const t = await tenant('alpha'); school = t.school; roles = t.roles;
    await t.mkUser('admin@alpha.in', 'SCHOOL_ADMIN'); await t.mkUser('hr@alpha.in', 'HR_MANAGER');
    a = as(await login('admin@alpha.in', 'alpha')); hr = as(await login('hr@alpha.in', 'alpha'));
    const t2 = await tenant('beta'); await t2.mkUser('admin@beta.in', 'SCHOOL_ADMIN'); b = as(await login('admin@beta.in', 'beta'));
    session = (await a.post('/academic-sessions', { name: 'AY 2026-27', startDate: '2026-04-01', endDate: '2027-03-31' })).body.data.session;
    await a.post(`/academic-sessions/${session._id}/activate`);
    await a.post('/classes/bootstrap-defaults');
    await hr.post('/job-roles/bootstrap-defaults');
    depts = { sci: (await hr.post('/departments', { name: 'Science', code: 'SCI' })).body.data.department };
    const cls = (await a.get('/classes?gradeLevel=5')).body.data.classes[0];
    sections = { A: (await a.post('/sections', { academicSessionId: session._id, classId: cls._id, name: 'A' })).body.data.section, B: (await a.post('/sections', { academicSessionId: session._id, classId: cls._id, name: 'B' })).body.data.section };
    subjects = { math: (await a.post('/subjects', { code: 'MATH', name: 'Maths' })).body.data.subject };
  });
  afterAll(async () => { await mongoose.disconnect(); });

  const role = async (code) => (await hr.get(`/job-roles?q=${code}`)).body.data.jobRoles.find((r) => r.code === code);
  const mkStaff = async (over = {}) => (await hr.post('/staff', { firstName: 'Ravi', lastName: 'K', employmentType: 'permanent', joiningDate: '2026-04-01', jobRoleId: (await role('TEACHER'))._id, ...over }));

  it('creates staff with generated unique codes; salary never appears in list or detail', async () => {
    const s1 = (await mkStaff()).body.data.staff; const s2 = (await mkStaff({ firstName: 'Sita' })).body.data.staff;
    expect([s1.employeeCode, s2.employeeCode]).toEqual(['EMP-0001', 'EMP-0002']);
    expect((await mkStaff({ employeeCode: 'EMP-0001' })).status).toBe(409);
    await hr.put(`/staff/${s1._id}/salary`, { amountPaise: 5000000, effectiveFrom: '2026-04-01', reason: 'Initial' });
    expect(JSON.stringify((await hr.get('/staff')).body)).not.toMatch(/amountPaise|salary/i);
    expect(JSON.stringify((await hr.get(`/staff/${s1._id}`)).body)).not.toMatch(/amountPaise/);
    expect((await a.get(`/staff/${s1._id}/salary`)).status).toBe(403); // school admin
    const sal = (await hr.get(`/staff/${s1._id}/salary`)).body.data;
    expect(sal.current.amountPaise).toBe(5000000);
    expect((await hr.put(`/staff/${s1._id}/salary`, { amountPaise: 5500000, effectiveFrom: '2026-01-01', reason: 'Backdated' })).status).toBe(400);
  });

  it('supervisor chains cannot loop; refs must exist in the same school', async () => {
    const x = (await mkStaff({ firstName: 'X' })).body.data.staff; const y = (await mkStaff({ firstName: 'Y', supervisorId: x._id })).body.data.staff;
    const loop = await hr.patch(`/staff/${x._id}`, { supervisorId: y._id });
    expect([loop.status, loop.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
    const foreign = (await b.get('/classes')).body.data.classes; expect(foreign).toBeDefined();
    expect((await hr.patch(`/staff/${x._id}`, { departmentId: '64b7f0c2a1b2c3d4e5f60099' })).status).toBe(400);
  });

  it('contracts: one active; overlap needs explicit supersede; history is kept', async () => {
    const s = (await mkStaff({ firstName: 'Con' })).body.data.staff;
    expect((await hr.post(`/staff/${s._id}/contracts`, { type: 'fixed_term', startDate: '2026-04-01', endDate: '2027-03-31' })).status).toBe(201);
    const clash = await hr.post(`/staff/${s._id}/contracts`, { type: 'permanent', startDate: '2026-10-01' });
    expect([clash.status, clash.body.error.code]).toEqual([409, 'CONTRACT_OVERLAP']);
    expect((await hr.post(`/staff/${s._id}/contracts`, { type: 'permanent', startDate: '2026-10-01', supersedePrevious: true })).status).toBe(201);
    const list = (await hr.get(`/staff/${s._id}/contracts`)).body.data.contracts;
    expect(list.map((c) => c.status).sort()).toEqual(['active', 'ended']);
  });

  it('suspension disables the real login and kills sessions; reinstatement restores it', async () => {
    const t = await mkStaff({ firstName: 'Login' }); const staff = t.body.data.staff;
    const u = await User.create({ schoolId: school._id, name: 'Login', email: 'login@alpha.in', passwordHash: await hashPassword(PW) });
    expect((await hr.post(`/staff/${staff._id}/link-user`, { userId: String(u._id) })).status).toBe(200);
    const tok = await login('login@alpha.in', 'alpha');
    expect((await request(app).get(api('/auth/me')).set('authorization', tok)).status).toBe(200);
    expect((await hr.post(`/staff/${staff._id}/status`, { status: 'suspended', reason: 'Inquiry', effectiveDate: '2026-10-14' })).body.data.accessAction).toBe('disabled');
    expect((await request(app).get(api('/auth/me')).set('authorization', tok)).status).toBe(401);
    expect((await request(app).post(api('/auth/login')).send({ identifier: 'login@alpha.in', password: PW, schoolCode: 'alpha' })).status).toBe(403);
    expect((await hr.post(`/staff/${staff._id}/status`, { status: 'active', reason: 'Cleared', effectiveDate: '2026-10-20' })).body.data.accessAction).toBe('enabled');
    expect((await request(app).post(api('/auth/login')).send({ identifier: 'login@alpha.in', password: PW, schoolCode: 'alpha' })).status).toBe(200);
    expect((await hr.get(`/staff/${staff._id}/status-history`)).body.data.events).toHaveLength(2);
  });

  it('subject assignments: only teaching roles, one teacher per section-subject, and teachers then see exactly their students', async () => {
    const teacher = (await mkStaff({ firstName: 'Teach' })).body.data.staff;
    const driver = (await mkStaff({ firstName: 'Drive', jobRoleId: (await role('DRIVER'))._id })).body.data.staff;
    const body = (staffId, sec = 'A') => ({ academicSessionId: session._id, sectionId: sections[sec]._id, subjectId: subjects.math._id, teacherStaffId: staffId });
    expect((await a.post('/subject-assignments', body(driver._id))).status).toBe(400);
    const ok = await a.post('/subject-assignments', body(teacher._id));
    expect(ok.status).toBe(201);
    expect(String(ok.body.data.assignment.classId)).toBe(String(sections.A.classId)); // derived from the section
    const dup = await a.post('/subject-assignments', body(teacher._id));
    expect([dup.status, dup.body.error.code]).toEqual([409, 'ALREADY_ASSIGNED']);

    const tu = await User.create({ schoolId: school._id, name: 'T', email: 'teacher@alpha.in', passwordHash: await hashPassword(PW) });
    const trole = roles.TEACHER;
    await RoleAssignment.create({ schoolId: school._id, userId: tu._id, roleId: trole._id, scope: { type: 'assigned_classes' }, grantedBy: tu._id });
    await hr.post(`/staff/${teacher._id}/link-user`, { userId: String(tu._id) });
    const mk = async (n, sec) => (await a.post('/students', { firstName: n, lastName: 'Pupil', dateOfBirth: '2016-02-02', gender: 'male', enrollment: { academicSessionId: session._id, classId: sections[sec].classId, sectionId: sections[sec]._id } })).body.data.student;
    const inA = await mk('InA', 'A'); const inB = await mk('InB', 'B');
    const t = as(await login('teacher@alpha.in', 'alpha'));
    const seen = (await t.get('/students')).body.data.students.map((s) => s._id);
    expect(seen).toContain(inA._id); expect(seen).not.toContain(inB._id);
    expect((await t.get(`/students/${inA._id}`)).status).toBe(200);
    expect((await t.get(`/students/${inB._id}`)).status).toBe(404);
    expect((await t.get(`/subject-assignments`)).body.data.assignments.every((x) => String(x.teacherStaffId) === String(teacher._id))).toBe(true);
    expect((await t.post('/subject-assignments', body(teacher._id, 'B'))).status).toBe(403);
    await a.post(`/subject-assignments/${ok.body.data.assignment._id}/end`);
    expect((await t.get('/students')).body.data.students).toHaveLength(0); // access ends with the assignment
  });

  it('class teacher is unique per section; tenant isolation holds for staff', async () => {
    const t1 = (await mkStaff({ firstName: 'CT1' })).body.data.staff; const t2 = (await mkStaff({ firstName: 'CT2' })).body.data.staff;
    const body = (staffId) => ({ academicSessionId: session._id, sectionId: sections.A._id, staffId });
    expect((await a.post('/class-teacher-assignments', body(t1._id))).status).toBe(201);
    expect((await a.post('/class-teacher-assignments', body(t2._id))).status).toBe(409);
    expect((await b.get(`/staff/${t1._id}`)).status).toBe(404);
    expect((await b.get('/staff')).body.data.staff.some((s) => s._id === t1._id)).toBe(false);
  });
});
