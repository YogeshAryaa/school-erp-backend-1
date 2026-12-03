// REQUIRES a real MongoDB: TEST_MONGODB_URI=mongodb://localhost:27017/erp_test npm test
// Skipped automatically when TEST_MONGODB_URI is unset. (Not executed in the build environment: no MongoDB available.)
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
import { PasswordResetToken } from '../../src/modules/auth/resetToken.model.js';

const URI = process.env.TEST_MONGODB_URI;
const PW = 'Correct-horse-9';
const api = (p) => `/api/v1${p}`;

describe.skipIf(!URI)('auth + RBAC against MongoDB', () => {
  let school, otherSchool, admin, teacher, roles = {};
  const login = (identifier, password = PW, schoolCode = 'demo') => request(app).post(api('/auth/login')).send({ identifier, password, schoolCode });

  beforeAll(async () => {
    await mongoose.connect(URI);
    await mongoose.connection.dropDatabase();
    school = await School.create({ name: 'Demo', code: 'demo' });
    otherSchool = await School.create({ name: 'Other', code: 'other' });
    for (const t of ROLE_TEMPLATES) roles[t.key] = await Role.create({ schoolId: school._id, key: t.key, name: t.name, defaultScope: t.defaultScope, permissions: t.permissions });
    const passwordHash = await hashPassword(PW);
    admin = await User.create({ schoolId: school._id, name: 'Admin', email: 'admin@demo.in', passwordHash });
    teacher = await User.create({ schoolId: school._id, name: 'Teacher', email: 'teacher@demo.in', passwordHash });
    await User.create({ schoolId: otherSchool._id, name: 'Foreign', email: 'foreign@other.in', passwordHash });
    await RoleAssignment.create({ schoolId: school._id, userId: admin._id, roleId: roles.SCHOOL_ADMIN._id, grantedBy: admin._id });
    await RoleAssignment.create({ schoolId: school._id, userId: teacher._id, roleId: roles.TEACHER._id, scope: { type: 'assigned_classes' }, grantedBy: admin._id });
  });
  afterAll(async () => { await mongoose.disconnect(); });

  it('logs in, returns navigation from real permissions, and never leaks hashes', async () => {
    const res = await login('teacher@demo.in');
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|\$2[aby]\$/);
    const nav = await request(app).get(api('/auth/me/navigation')).set('authorization', `Bearer ${res.body.data.accessToken}`);
    const keys = nav.body.data.modules.map((m) => m.key);
    expect(keys).toContain('attendance');
    expect(keys).not.toContain('fees');
    expect(keys).not.toContain('administration');
  });

  it('teacher is forbidden from role administration (403)', async () => {
    const t = (await login('teacher@demo.in')).body.data.accessToken;
    expect((await request(app).get(api('/roles')).set('authorization', `Bearer ${t}`)).status).toBe(403);
  });

  it('admin cannot assign a role containing permissions the admin lacks (escalation) nor self-assign', async () => {
    const a = (await login('admin@demo.in')).body.data.accessToken;
    const salary = await request(app).post(api(`/users/${teacher._id}/role-assignments`)).set('authorization', `Bearer ${a}`).send({ roleId: String(roles.HR_MANAGER._id) });
    expect([salary.status, salary.body.error.code]).toEqual([403, 'ROLE_ESCALATION']);
    const self = await request(app).post(api(`/users/${admin._id}/role-assignments`)).set('authorization', `Bearer ${a}`).send({ roleId: String(roles.TEACHER._id) });
    expect(self.status).toBe(403);
  });

  it('revoking an assignment takes effect immediately', async () => {
    const a = (await login('admin@demo.in')).body.data.accessToken;
    const add = await request(app).post(api(`/users/${teacher._id}/role-assignments`)).set('authorization', `Bearer ${a}`).send({ roleId: String(roles.SCHOOL_ADMIN._id) });
    expect(add.status).toBe(201);
    const t = (await login('teacher@demo.in')).body.data.accessToken;
    expect((await request(app).get(api('/auth/me/permissions')).set('authorization', `Bearer ${t}`)).body.data.grants.some((g) => g.code === 'audit_logs.read')).toBe(true);
    await request(app).delete(api(`/users/${teacher._id}/role-assignments/${add.body.data.assignment._id}`)).set('authorization', `Bearer ${a}`);
    expect((await request(app).get(api('/auth/me/permissions')).set('authorization', `Bearer ${t}`)).body.data.grants.some((g) => g.code === 'audit_logs.read')).toBe(false);
  });

  it('rejects a client-supplied foreign schoolId', async () => {
    const a = (await login('admin@demo.in')).body.data.accessToken;
    const res = await request(app).get(api(`/roles?schoolId=${otherSchool._id}`)).set('authorization', `Bearer ${a}`);
    expect([res.status, res.body.error.code]).toEqual([403, 'CROSS_SCHOOL_ACCESS']);
  });

  it('a user from another school cannot log in via this school code', async () => {
    expect((await login('foreign@other.in')).status).toBe(401);
  });

  it('logout revokes the session; logout-all kills other sessions', async () => {
    const s1 = (await login('teacher@demo.in')).body.data.accessToken;
    const s2 = (await login('teacher@demo.in')).body.data.accessToken;
    await request(app).post(api('/auth/logout')).set('authorization', `Bearer ${s1}`);
    expect((await request(app).get(api('/auth/me')).set('authorization', `Bearer ${s1}`)).status).toBe(401);
    await request(app).post(api('/auth/logout-all')).set('authorization', `Bearer ${s2}`);
    expect((await request(app).get(api('/auth/me')).set('authorization', `Bearer ${s2}`)).status).toBe(401);
  });

  it('refresh rotates and detects reuse', async () => {
    const res = await login('teacher@demo.in');
    const cookie = res.headers['set-cookie'][0].split(';')[0];
    const r1 = await request(app).post(api('/auth/refresh')).set('cookie', cookie);
    expect(r1.status).toBe(200);
    const replay = await request(app).post(api('/auth/refresh')).set('cookie', cookie);
    expect(replay.status).toBe(401);
    const newCookie = r1.headers['set-cookie'][0].split(';')[0];
    expect((await request(app).post(api('/auth/refresh')).set('cookie', newCookie)).status).toBe(401); // session revoked on reuse
  });

  it('disabled users cannot log in and existing sessions stop working', async () => {
    const t = (await login('teacher@demo.in')).body.data.accessToken;
    await User.updateOne({ _id: teacher._id }, { status: 'disabled' });
    expect((await request(app).get(api('/auth/me')).set('authorization', `Bearer ${t}`)).status).toBe(401);
    expect((await login('teacher@demo.in')).status).toBe(403);
    await User.updateOne({ _id: teacher._id }, { status: 'active' });
  });

  it('locks the account after repeated failures', async () => {
    const u = await User.create({ schoolId: school._id, name: 'L', email: 'lock@demo.in', passwordHash: await hashPassword(PW) });
    for (let i = 0; i < 5; i++) await login('lock@demo.in', 'wrong-password-1');
    const res = await login('lock@demo.in');
    expect([res.status, res.body.error.code]).toEqual([429, 'ACCOUNT_LOCKED']);
    expect(u).toBeTruthy();
  });

  it('password reset token is single-use and expired tokens fail', async () => {
    const u = await User.findOne({ email: 'teacher@demo.in' });
    const { randomToken, sha256 } = await import('../../src/shared/utils/crypto.js');
    const token = randomToken(32);
    await PasswordResetToken.create({ schoolId: school._id, userId: u._id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 60000) });
    const first = await request(app).post(api('/auth/reset-password')).send({ token, newPassword: 'Brand-new-pass-77' });
    expect(first.status).toBe(200);
    expect((await request(app).post(api('/auth/reset-password')).send({ token, newPassword: 'Another-pass-88' })).status).toBe(400);
    const old = randomToken(32);
    await PasswordResetToken.create({ schoolId: school._id, userId: u._id, tokenHash: sha256(old), expiresAt: new Date(Date.now() - 1000) });
    expect((await request(app).post(api('/auth/reset-password')).send({ token: old, newPassword: 'Another-pass-88' })).status).toBe(400);
  });

  it('forgot-password answers identically for known and unknown accounts', async () => {
    const a = await request(app).post(api('/auth/forgot-password')).send({ identifier: 'admin@demo.in' });
    const b = await request(app).post(api('/auth/forgot-password')).send({ identifier: 'nobody@demo.in' });
    expect([a.status, a.body.data]).toEqual([b.status, b.body.data]);
  });
});
