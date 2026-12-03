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
import { PasswordResetToken } from '../../src/modules/auth/resetToken.model.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { hashPassword } from '../../src/shared/utils/crypto.js';

const URI = process.env.TEST_MONGODB_URI;
const PW = 'Correct-horse-9';
const api = (p) => `/api/v1${p}`;

describe.skipIf(!URI)('Phase C + user management against MongoDB', () => {
  let schoolA, schoolB, admin, tokenA, tokenB;
  const as = (t) => ({ get: (p) => request(app).get(api(p)).set('authorization', t), post: (p, b) => request(app).post(api(p)).set('authorization', t).send(b), patch: (p, b) => request(app).patch(api(p)).set('authorization', t).send(b), del: (p) => request(app).delete(api(p)).set('authorization', t) });

  async function setup(code) {
    const school = await School.create({ name: code, code });
    for (const t of ROLE_TEMPLATES) await Role.create({ schoolId: school._id, key: t.key, name: t.name, defaultScope: t.defaultScope, permissions: t.permissions });
    const user = await User.create({ schoolId: school._id, name: `Admin ${code}`, email: `admin@${code}.in`, passwordHash: await hashPassword(PW) });
    const role = await Role.findOne({ schoolId: school._id, key: 'SCHOOL_ADMIN' });
    await RoleAssignment.create({ schoolId: school._id, userId: user._id, roleId: role._id, grantedBy: user._id });
    const res = await request(app).post(api('/auth/login')).send({ identifier: user.email, password: PW, schoolCode: code });
    return { school, user, token: `Bearer ${res.body.data.accessToken}` };
  }

  beforeAll(async () => {
    await mongoose.connect(URI);
    await mongoose.connection.dropDatabase();
    await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
    ({ school: schoolA, user: admin, token: tokenA } = await setup('alpha'));
    ({ school: schoolB, token: tokenB } = await setup('beta'));
  });
  afterAll(async () => { await mongoose.disconnect(); });

  it('academic sessions: only one active, no overlap, closed is read-only, lifecycle enforced', async () => {
    const a = as(tokenA);
    const s1 = (await a.post('/academic-sessions', { name: 'AY 2026-27', startDate: '2026-04-01', endDate: '2027-03-31' })).body.data.session;
    const overlap = await a.post('/academic-sessions', { name: 'AY overlap', startDate: '2027-01-01', endDate: '2027-12-31' });
    expect([overlap.status, overlap.body.error.code]).toEqual([409, 'SESSION_OVERLAP']);
    const s2 = (await a.post('/academic-sessions', { name: 'AY 2027-28', startDate: '2027-04-01', endDate: '2028-03-31' })).body.data.session;
    expect((await a.post(`/academic-sessions/${s1._id}/activate`)).status).toBe(200);
    const second = await a.post(`/academic-sessions/${s2._id}/activate`);
    expect([second.status, second.body.error.code]).toEqual([409, 'SESSION_ALREADY_ACTIVE']);
    expect((await a.post(`/academic-sessions/${s2._id}/close`)).status).toBe(409); // planned -> closed not allowed
    expect((await a.post(`/academic-sessions/${s1._id}/close`)).status).toBe(200);
    const edit = await a.patch(`/academic-sessions/${s1._id}`, { name: 'Renamed' });
    expect([edit.status, edit.body.error.code]).toEqual([409, 'SESSION_CLOSED']);
    expect((await a.post(`/academic-sessions/${s2._id}/activate`)).status).toBe(200);
  });

  it('tenant isolation: school B cannot read or modify school A records, and listings only show own school', async () => {
    const a = as(tokenA); const b = as(tokenB);
    const cls = (await a.post('/classes', { name: 'Class 7', gradeLevel: 7 })).body.data.class;
    expect((await b.patch(`/classes/${cls._id}`, { name: 'Pwned' })).status).toBe(404);
    expect((await b.del(`/classes/${cls._id}`)).status).toBe(404);
    expect((await b.get('/classes')).body.data.classes.some((c) => c._id === cls._id)).toBe(false);
    const sessionA = (await a.get('/academic-sessions')).body.data.sessions[0];
    const cross = await b.post('/sections', { academicSessionId: sessionA._id, classId: cls._id, name: 'A' });
    expect(cross.status).toBe(400); // references from another school are rejected
    expect((await b.get(`/users/${admin._id}`)).status).toBe(404);
  });

  it('classes: bootstrap is idempotent; duplicate names conflict; cannot archive with active sections', async () => {
    const b = as(tokenB);
    expect((await b.post('/classes/bootstrap-defaults')).body.data).toEqual({ created: 12, alreadyPresent: 0 });
    expect((await b.post('/classes/bootstrap-defaults')).body.data).toEqual({ created: 0, alreadyPresent: 12 });
    expect((await b.post('/classes', { name: 'Class 1', gradeLevel: 1 })).status).toBe(409);
    const s = (await b.post('/academic-sessions', { name: 'AY B', startDate: '2026-04-01', endDate: '2027-03-31' })).body.data.session;
    const c1 = (await b.get('/classes?gradeLevel=1')).body.data.classes[0];
    expect((await b.post('/sections', { academicSessionId: s._id, classId: c1._id, name: 'A' })).status).toBe(201);
    expect((await b.post('/sections', { academicSessionId: s._id, classId: c1._id, name: 'A' })).status).toBe(409);
    expect((await b.del(`/classes/${c1._id}`)).status).toBe(409);
  });

  it('calendar: events must fall inside the session; working days honour holidays and weekly offs', async () => {
    const a = as(tokenA);
    const s = (await a.get('/academic-sessions?status=active')).body.data.sessions[0];
    expect((await a.post('/calendar/events', { academicSessionId: s._id, type: 'holiday', title: 'Too early', startDate: '2020-01-01', endDate: '2020-01-01' })).status).toBe(400);
    expect((await a.post('/calendar/events', { academicSessionId: s._id, type: 'holiday', title: 'Diwali', startDate: '2027-11-01', endDate: '2027-11-02' })).status).toBe(201);
    const wd = await a.get(`/calendar/working-days?academicSessionId=${s._id}&from=2027-11-01&to=2027-11-07`);
    expect(wd.body.data.days).not.toContain('2027-11-01');
    expect(wd.body.data.days).not.toContain('2027-11-07'); // Sunday
  });

  it('settings: partial updates merge; invalid values rejected; school code immutable', async () => {
    const a = as(tokenA);
    await a.patch('/school/settings', { attendance: { minimumPercentage: 80 } });
    await a.patch('/school/settings', { fees: { dueDayOfMonth: 5 } });
    const s = (await a.get('/school/settings')).body.data.settings;
    expect([s.attendance.minimumPercentage, s.fees.dueDayOfMonth, s.attendance.lateAfterMinutes]).toEqual([80, 5, 15]);
    expect((await a.patch('/school', { code: 'hijack' })).status).toBe(400);
  });

  it('users: invite -> activate; disable revokes sessions; enable restores; duplicate email conflicts', async () => {
    const a = as(tokenA);
    const created = await a.post('/users', { name: 'Invitee', email: 'invitee@alpha.in' });
    expect(created.body.data.user.status).toBe('invited');
    expect((await a.post('/users', { name: 'Dup', email: 'invitee@alpha.in' })).status).toBe(409);
    const u = await User.findOne({ email: 'invitee@alpha.in' });
    expect((await request(app).post(api('/auth/login')).send({ identifier: 'invitee@alpha.in', password: PW, schoolCode: 'alpha' })).status).toBe(401); // cannot log in before activating
    const { randomToken, sha256 } = await import('../../src/shared/utils/crypto.js');
    const t = randomToken(32);
    await PasswordResetToken.create({ schoolId: schoolA._id, userId: u._id, tokenHash: sha256(t), expiresAt: new Date(Date.now() + 60000) });
    expect((await request(app).post(api('/auth/reset-password')).send({ token: t, newPassword: 'Activated-pass-55' })).status).toBe(200);
    const login = await request(app).post(api('/auth/login')).send({ identifier: 'invitee@alpha.in', password: 'Activated-pass-55', schoolCode: 'alpha' });
    expect(login.status).toBe(200);
    const bearer = `Bearer ${login.body.data.accessToken}`;
    expect((await a.post(`/users/${u._id}/disable`)).status).toBe(200);
    expect((await request(app).get(api('/auth/me')).set('authorization', bearer)).status).toBe(401);
    expect((await a.post(`/users/${u._id}/enable`)).status).toBe(200);
  });
});
