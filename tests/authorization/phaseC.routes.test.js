import { describe, it, expect, afterEach } from 'vitest';
import request from 'supertest';
import { vi } from 'vitest';
import app from '../../src/app.js';
import { actAs, OTHER_SCHOOL, SOME_ID, USER } from '../helpers/actAs.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';

afterEach(() => vi.restoreAllMocks());
const api = (p) => `/api/v1${p}`;
const call = (method, path, token, body) => request(app)[method](api(path)).set('authorization', token).send(body);

const ENDPOINTS = [
  ['get', '/users'], ['post', '/users', { name: 'X', email: 'x@y.in' }], ['get', `/users/${SOME_ID}`], ['patch', `/users/${SOME_ID}`, { name: 'Y' }],
  ['post', `/users/${SOME_ID}/disable`], ['post', `/users/${SOME_ID}/enable`],
  ['get', '/school'], ['patch', '/school', { name: 'N' }], ['get', '/school/settings'], ['patch', '/school/settings', { notifications: { sms: true } }],
  ['get', '/academic-sessions'], ['post', '/academic-sessions', { name: 'AY 26-27', startDate: '2026-04-01', endDate: '2027-03-31' }],
  ['post', `/academic-sessions/${SOME_ID}/activate`], ['post', `/academic-sessions/${SOME_ID}/close`], ['patch', `/academic-sessions/${SOME_ID}`, { name: 'Z Z Z' }],
  ['get', '/calendar/events'], ['post', '/calendar/events', { academicSessionId: SOME_ID, type: 'holiday', title: 'Diwali', startDate: '2026-11-08', endDate: '2026-11-08' }],
  ['get', `/calendar/working-days?academicSessionId=${SOME_ID}`],
  ['get', '/classes'], ['post', '/classes', { name: 'Class 1', gradeLevel: 1 }], ['post', '/classes/bootstrap-defaults'], ['delete', `/classes/${SOME_ID}`],
  ['get', '/sections'], ['post', '/sections', { academicSessionId: SOME_ID, classId: SOME_ID, name: 'A' }],
  ['get', '/subjects'], ['post', '/subjects', { code: 'MATH', name: 'Maths' }],
  ['get', '/grading-schemes'], ['post', '/grading-schemes', { name: 'CBSE', passPercentage: 33, bands: [{ grade: 'A', minPercent: 0, maxPercent: 100 }] }],
  ['get', '/locations'], ['post', '/locations', { type: 'campus', name: 'Main', code: 'MAIN' }],
];

describe('every Phase C/user endpoint denies a user with no relevant permission (403)', () => {
  it.each(ENDPOINTS)('%s %s', async (method, path, body) => {
    const token = actAs(['portal.parent.access'], { scope: 'linked_children' });
    const res = await call(method, path, token, body);
    expect([res.status, res.body.error?.code]).toEqual([403, 'FORBIDDEN']);
  });
});

describe('a Parent / Student / Gate Guard / Accountant template cannot reach configuration', () => {
  const byKey = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, r]));
  it.each(['PARENT', 'STUDENT', 'GATE_GUARD', 'ACCOUNTANT', 'BUS_DRIVER', 'HOUSEKEEPING_WORKER'])('%s gets 403 on POST /academic-sessions and PATCH /school', async (key) => {
    const token = actAs(byKey[key].permissions);
    expect((await call('post', '/academic-sessions', token, { name: 'AY 26-27', startDate: '2026-04-01', endDate: '2027-03-31' })).status).toBe(403);
    expect((await call('patch', '/school', token, { name: 'Hacked' })).status).toBe(403);
    expect((await call('get', '/users', token)).status).toBe(403);
  });
  it('a Teacher cannot create classes, sessions or users', async () => {
    const token = actAs(byKey.TEACHER.permissions, { scope: 'assigned_classes' });
    for (const [m, p, b] of [['post', '/classes', { name: 'C', gradeLevel: 1 }], ['post', '/academic-sessions', { name: 'AY 26-27', startDate: '2026-04-01', endDate: '2027-03-31' }], ['post', '/users', { name: 'X', email: 'x@y.in' }]]) {
      expect((await call(m, p, token, b)).status).toBe(403);
    }
  });
});

describe('cross-school protection', () => {
  const all = ['users.read', 'classes.read', 'schools.read', 'academic_sessions.create'];
  it('rejects a foreign schoolId in query, params-free routes and body before validation', async () => {
    const token = actAs(all);
    for (const res of [
      await call('get', `/classes?schoolId=${OTHER_SCHOOL}`, token),
      await call('post', '/academic-sessions', token, { schoolId: OTHER_SCHOOL, name: 'AY 26-27', startDate: '2026-04-01', endDate: '2027-03-31' }),
    ]) expect([res.status, res.body.error.code]).toEqual([403, 'CROSS_SCHOOL_ACCESS']);
  });
});

describe('validation (after authorization)', () => {
  const admin = ROLE_TEMPLATES.find((r) => r.key === 'SCHOOL_ADMIN').permissions;
  const bad = async (method, path, body) => { const r = await call(method, path, actAs(admin), body); return [r.status, r.body.error?.code]; };
  it('rejects mass assignment and malformed input', async () => {
    expect(await bad('post', '/classes', { name: 'C', gradeLevel: 1, schoolId: undefined, status: 'archived' })).toEqual([400, 'VALIDATION_ERROR']);
    expect(await bad('post', '/classes', { name: 'C', gradeLevel: 13 })).toEqual([400, 'VALIDATION_ERROR']);
    expect(await bad('post', '/subjects', { code: 'bad code!', name: 'x' })).toEqual([400, 'VALIDATION_ERROR']);
    expect(await bad('post', '/users', { name: 'No identifier' })).toEqual([400, 'VALIDATION_ERROR']);
    expect(await bad('post', '/users', { name: 'A', email: 'a@b.in', status: 'active', passwordHash: 'x' })).toEqual([400, 'VALIDATION_ERROR']);
    expect(await bad('patch', '/school', { code: 'steal' })).toEqual([400, 'VALIDATION_ERROR']);
    expect(await bad('patch', '/school/settings', { fees: { dueDayOfMonth: 40 } })).toEqual([400, 'VALIDATION_ERROR']);
    expect(await bad('get', '/classes?sort=$where')).toEqual([400, 'VALIDATION_ERROR']);
    expect(await bad('get', '/users?status[$ne]=active')).toEqual([400, 'VALIDATION_ERROR']);
    expect(await bad('patch', '/classes/not-an-id', { name: 'X' })).toEqual([400, 'VALIDATION_ERROR']);
  });
  it('rejects bad dates / invalid business input before touching the database', async () => {
    expect(await bad('post', '/academic-sessions', { name: 'AY 26-27', startDate: '2026-02-30', endDate: '2027-03-31' })).toEqual([400, 'VALIDATION_ERROR']);
    expect(await bad('post', '/academic-sessions', { name: 'AY 26-27', startDate: '2027-03-31', endDate: '2026-04-01' })).toEqual([400, 'VALIDATION_ERROR']);
    expect(await bad('post', '/academic-sessions', { name: 'AY 26-27', startDate: '2026-04-01', endDate: '2026-04-05' })).toEqual([400, 'VALIDATION_ERROR']);
    const gap = [{ grade: 'A', minPercent: 50, maxPercent: 100 }, { grade: 'B', minPercent: 0, maxPercent: 40 }];
    expect(await bad('post', '/grading-schemes', { name: 'Bad', passPercentage: 33, bands: gap })).toEqual([400, 'VALIDATION_ERROR']);
    expect(await bad('post', '/locations', { type: 'floor', name: 'F1', code: 'F1' })).toEqual([400, 'VALIDATION_ERROR']); // floor needs a building parent
  });
});

describe('privilege-escalation guards that need no database', () => {
  const admin = ROLE_TEMPLATES.find((r) => r.key === 'SCHOOL_ADMIN').permissions;
  it('cannot assign roles to yourself', async () => {
    const res = await call('post', `/users/${USER}/role-assignments`, actAs(admin), { roleId: SOME_ID });
    expect([res.status, res.body.error.code]).toEqual([403, 'ROLE_ESCALATION']);
  });
  it('cannot revoke your own assignments', async () => {
    const res = await call('delete', `/users/${USER}/role-assignments/${SOME_ID}`, actAs(admin));
    expect([res.status, res.body.error.code]).toEqual([403, 'ROLE_ESCALATION']);
  });
  it('cannot disable your own account', async () => {
    const res = await call('post', `/users/${USER}/disable`, actAs(admin));
    expect(res.status).toBe(403);
  });
});

describe('denied access is audited', () => {
  it('records authz.denied', async () => {
    const token = actAs(['portal.parent.access']);
    const { AuditLog } = await import('../../src/modules/audit/model.js');
    await call('get', '/users', token);
    expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ action: 'authz.denied', result: 'denied' }));
  });
});
