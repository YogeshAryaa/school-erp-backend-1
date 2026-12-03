import { describe, it, expect, afterEach, vi } from 'vitest';
import request from 'supertest';
import app from '../../src/app.js';
import { actAs, SOME_ID, USER } from '../helpers/actAs.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { Staff, StaffStatusEvent } from '../../src/modules/staff/model.js';
import { StaffCredential, StaffSalaryRecord } from '../../src/modules/staff/records.model.js';
import { User } from '../../src/modules/users/model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { Student } from '../../src/modules/students/model.js';
import { SubjectAssignment, ClassTeacherAssignment } from '../../src/modules/academics/model.js';
import { AuditLog } from '../../src/modules/audit/model.js';

afterEach(() => vi.restoreAllMocks());
const api = (p) => `/api/v1${p}`;
const call = (method, path, token, body) => request(app)[method](api(path)).set('authorization', token).send(body);
const perms = (key) => ROLE_TEMPLATES.find((r) => r.key === key).permissions;
const hr = perms('HR_MANAGER');
const OTHER_USER = '64b7f0c2a1b2c3d4e5f60077';

const staffBody = { firstName: 'Ravi', lastName: 'Kumar', jobRoleId: SOME_ID, employmentType: 'permanent', joiningDate: '2026-04-01' };
const ENDPOINTS = [
  ['get', '/staff'], ['post', '/staff', staffBody], ['get', `/staff/${SOME_ID}`], ['patch', `/staff/${SOME_ID}`, { firstName: 'X' }],
  ['post', `/staff/${SOME_ID}/status`, { status: 'suspended', reason: 'Inquiry', effectiveDate: '2026-10-01' }], ['get', `/staff/${SOME_ID}/status-history`], ['post', `/staff/${SOME_ID}/link-user`, { userId: SOME_ID }],
  ['get', `/staff/${SOME_ID}/contracts`], ['post', `/staff/${SOME_ID}/contracts`, { type: 'permanent', startDate: '2026-04-01' }],
  ['get', `/staff/${SOME_ID}/credentials`], ['post', `/staff/${SOME_ID}/credentials`, { type: 'first_aid', title: 'First aid' }], ['post', `/staff/${SOME_ID}/credentials/${SOME_ID}/verify`], ['get', '/staff/credentials/expiring'],
  ['get', `/staff/${SOME_ID}/salary`], ['put', `/staff/${SOME_ID}/salary`, { amountPaise: 100, effectiveFrom: '2026-04-01', reason: 'Initial' }],
  ['get', '/staff-assignments'], ['post', '/staff-assignments', { staffId: SOME_ID, type: 'duty', title: 'Gate duty', startDate: '2026-10-01' }], ['post', `/staff-assignments/${SOME_ID}/end`, {}],
  ['get', '/departments'], ['post', '/departments', { name: 'Science', code: 'SCI' }], ['get', '/job-roles'], ['post', '/job-roles/bootstrap-defaults'],
  ['get', '/subject-assignments'], ['post', '/subject-assignments', { academicSessionId: SOME_ID, sectionId: SOME_ID, subjectId: SOME_ID, teacherStaffId: SOME_ID }],
  ['get', '/class-teacher-assignments'], ['post', '/class-teacher-assignments', { academicSessionId: SOME_ID, sectionId: SOME_ID, staffId: SOME_ID }],
];

describe('every Phase E endpoint denies an unrelated role (403)', () => {
  it.each(ENDPOINTS)('%s %s', async (method, path, body) => {
    const res = await call(method, path, actAs(['portal.parent.access'], { scope: 'linked_children' }), body);
    expect([res.status, res.body.error?.code]).toEqual([403, 'FORBIDDEN']);
  });
});

describe('salary is a separate permission area', () => {
  it('School Admin, Principal, Teacher, Accountant cannot read or set salary', async () => {
    for (const k of ['SCHOOL_ADMIN', 'PRINCIPAL', 'TEACHER', 'ACCOUNTANT']) {
      expect((await call('get', `/staff/${SOME_ID}/salary`, actAs(perms(k)))).status, `${k} read`).toBe(403);
      expect((await call('put', `/staff/${SOME_ID}/salary`, actAs(perms(k)), { amountPaise: 100, effectiveFrom: '2026-04-01', reason: 'Raise' })).status, `${k} write`).toBe(403);
    }
  });
  it('staff list queries never select salary-bearing fields and reject injected projections', async () => {
    const chain = { select: vi.fn().mockReturnThis(), sort: vi.fn().mockReturnThis(), skip: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([]) };
    vi.spyOn(Staff, 'find').mockReturnValue(chain); vi.spyOn(Staff, 'countDocuments').mockResolvedValue(0);
    const res = await call('get', '/staff', actAs(hr));
    expect(res.status).toBe(200);
    expect(chain.select.mock.calls[0][0]).not.toMatch(/salary|pay|wage|emergency|dateOfBirth/i);
    expect((await call('get', '/staff?select=salary', actAs(hr))).status).toBe(400);
  });
  it('setting a salary writes an audit event WITHOUT the amount', async () => {
    const token = actAs(hr);
    vi.spyOn(Staff, 'findOne').mockReturnValue({ select: async () => ({ _id: SOME_ID }) });
    vi.spyOn(StaffSalaryRecord, 'findOne').mockReturnValue({ sort: () => ({ lean: async () => null }) });
    vi.spyOn(StaffSalaryRecord, 'create').mockResolvedValue({ _id: SOME_ID, amountPaise: 4500000, currency: 'INR', effectiveFrom: new Date('2026-04-01'), reason: 'Initial', createdAt: new Date() });
    const res = await call('put', `/staff/${SOME_ID}/salary`, token, { amountPaise: 4500000, effectiveFrom: '2026-04-01', reason: 'Initial' });
    expect(res.status).toBe(201);
    expect(JSON.stringify(AuditLog.create.mock.calls)).not.toContain('4500000');
  });
  it('refuses fractional paise and backdated-before-latest salary records', async () => {
    expect((await call('put', `/staff/${SOME_ID}/salary`, actAs(hr), { amountPaise: 10.5, effectiveFrom: '2026-04-01', reason: 'Raise' })).status).toBe(400);
    const token = actAs(hr);
    vi.spyOn(Staff, 'findOne').mockReturnValue({ select: async () => ({ _id: SOME_ID }) });
    vi.spyOn(StaffSalaryRecord, 'findOne').mockReturnValue({ sort: () => ({ lean: async () => ({ effectiveFrom: new Date('2026-06-01') }) }) });
    expect((await call('put', `/staff/${SOME_ID}/salary`, token, { amountPaise: 100, effectiveFrom: '2026-04-01', reason: 'Backdate' })).status).toBe(400);
  });
});

describe('employment status changes revoke access', () => {
  function stubStaff(overrides = {}) {
    const staff = { _id: SOME_ID, status: 'active', userId: OTHER_USER, accessDisabledByStatus: false, save: vi.fn(), toObject() { return { _id: SOME_ID, status: this.status }; }, ...overrides };
    const user = { _id: OTHER_USER, status: 'active', save: vi.fn() };
    vi.spyOn(Staff, 'findOne').mockReturnValue({ select: async () => staff });
    const auth = User.findOne.getMockImplementation?.();
    vi.spyOn(User, 'findOne').mockImplementation(() => ({ lean: async () => ({ _id: USER, schoolId: '64b7f0c2a1b2c3d4e5f60001', name: 'HR', status: 'active', preferredLanguage: 'en' }), then: (res, rej) => Promise.resolve(user).then(res, rej) }));
    vi.spyOn(Session, 'updateMany').mockResolvedValue({ modifiedCount: 2 });
    vi.spyOn(StaffStatusEvent, 'create').mockResolvedValue({});
    return { staff, user };
  }
  const change = (token, body) => call('post', `/staff/${SOME_ID}/status`, token, { reason: 'Policy review', effectiveDate: '2026-10-14', ...body });

  it('suspension disables the login and revokes all sessions', async () => {
    const token = actAs(hr); const { staff, user } = stubStaff();
    const res = await change(token, { status: 'suspended' });
    expect([res.status, res.body.data.accessAction]).toEqual([200, 'disabled']);
    expect(user.status).toBe('disabled'); expect(staff.accessDisabledByStatus).toBe(true);
    expect(Session.updateMany).toHaveBeenCalledWith(expect.objectContaining({ userId: OTHER_USER, revokedAt: null }), expect.objectContaining({ $set: expect.objectContaining({ revokedReason: 'employment_suspended' }) }));
    expect(StaffStatusEvent.create).toHaveBeenCalledWith(expect.objectContaining({ from: 'active', to: 'suspended', accessAction: 'disabled' }));
  });
  it('reinstatement re-enables only a login that this policy disabled', async () => {
    const token = actAs(hr); const { staff, user } = stubStaff({ status: 'suspended', accessDisabledByStatus: true }); user.status = 'disabled';
    const res = await change(token, { status: 'active' });
    expect(res.body.data.accessAction).toBe('enabled'); expect(user.status).toBe('active');
    const token2 = actAs(hr); const s2 = stubStaff({ status: 'suspended', accessDisabledByStatus: false }); s2.user.status = 'disabled'; // an admin disabled it separately
    expect((await change(token2, { status: 'active' })).body.data.accessAction).toBe('none');
    expect(s2.user.status).toBe('disabled');
  });
  it('resignation keeps access during notice; exit then removes it', async () => {
    const t1 = actAs(hr); const a = stubStaff();
    expect((await change(t1, { status: 'resigned' })).body.data.accessAction).toBe('none');
    expect(a.user.status).toBe('active');
    const t2 = actAs(hr); const b = stubStaff({ status: 'resigned' });
    expect((await change(t2, { status: 'exited' })).body.data.accessAction).toBe('disabled');
    expect(b.user.status).toBe('disabled');
  });
  it('terminated staff cannot be reactivated, and invalid jumps are 409', async () => {
    stubStaff({ status: 'terminated' });
    expect([(await change(actAs(hr), { status: 'active' })).status]).toEqual([409]);
    stubStaff({ status: 'active' });
    expect((await change(actAs(hr), { status: 'exited' })).status).toBe(409);
  });
  it('nobody can change their own employment status', async () => {
    const token = actAs(hr); stubStaff({ userId: USER });
    const res = await change(token, { status: 'suspended' });
    expect([res.status, res.body.error.code]).toEqual([403, 'FORBIDDEN']);
    expect(StaffStatusEvent.create).not.toHaveBeenCalled();
  });
});

describe('credential verification', () => {
  it('a person cannot verify their own credential; others with the permission can', async () => {
    const token = actAs(hr);
    vi.spyOn(Staff, 'findOne').mockReturnValue({ select: async () => ({ _id: SOME_ID, userId: USER }) });
    const self = await call('post', `/staff/${SOME_ID}/credentials/${SOME_ID}/verify`, token);
    expect(self.status).toBe(403);
    const token2 = actAs(hr);
    vi.spyOn(Staff, 'findOne').mockReturnValue({ select: async () => ({ _id: SOME_ID, userId: OTHER_USER }) });
    vi.spyOn(StaffCredential, 'findOneAndUpdate').mockReturnValue({ lean: async () => ({ _id: SOME_ID, type: 'first_aid', status: 'verified', expiresOn: new Date('2099-01-01') }) });
    const ok = await call('post', `/staff/${SOME_ID}/credentials/${SOME_ID}/verify`, token2);
    expect([ok.status, ok.body.data.credential.effectiveStatus]).toEqual([200, 'verified']);
  });
  it('Principal can read credentials but not verify them', async () => {
    expect(perms('PRINCIPAL')).toContain('staff.credentials.read');
    expect((await call('post', `/staff/${SOME_ID}/credentials/${SOME_ID}/verify`, actAs(perms('PRINCIPAL')))).status).toBe(403);
  });
});

describe('teachers see only the students of their assigned sections', () => {
  const SECTION = '64b7f0c2a1b2c3d4e5f60aaa';
  function stubTeacher(sectionIds) {
    vi.spyOn(Staff, 'findOne').mockReturnValue({ select: () => ({ lean: async () => ({ _id: SOME_ID }) }) });
    vi.spyOn(SubjectAssignment, 'distinct').mockResolvedValue(sectionIds);
    vi.spyOn(ClassTeacherAssignment, 'distinct').mockResolvedValue([]);
  }
  it('list queries are restricted to the assigned sections', async () => {
    const token = actAs(perms('TEACHER'), { scope: 'assigned_classes' }); stubTeacher([SECTION]);
    const chain = { select: vi.fn().mockReturnThis(), sort: vi.fn().mockReturnThis(), skip: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(), lean: vi.fn().mockResolvedValue([]) };
    vi.spyOn(Student, 'find').mockReturnValue(chain); vi.spyOn(Student, 'countDocuments').mockResolvedValue(0);
    const res = await call('get', '/students?q=asha', token);
    expect(res.status).toBe(200);
    const filter = Student.find.mock.calls[0][0];
    expect(filter.$and).toEqual(expect.arrayContaining([{ 'current.sectionId': { $in: [SECTION] } }]));
    expect(filter.$and).toHaveLength(2); // scope AND search: the search $or never overwrites the scope
  });
  it('a single student outside the assigned sections is 404; the lookup is constrained by the same filter', async () => {
    const token = actAs(perms('TEACHER'), { scope: 'assigned_classes' }); stubTeacher([SECTION]);
    vi.spyOn(Student, 'findOne').mockReturnValue({ select: async () => null });
    const res = await call('get', `/students/${SOME_ID}`, token);
    expect(res.status).toBe(404);
    expect(Student.findOne.mock.calls[0][0]).toMatchObject({ _id: SOME_ID, 'current.sectionId': { $in: [SECTION] } });
  });
  it('a teacher with no assignments gets nothing', async () => {
    const token = actAs(perms('TEACHER'), { scope: 'assigned_classes' }); stubTeacher([]);
    const res = await call('get', '/students', token);
    expect([res.status, res.body.data.students]).toEqual([200, []]);
  });
});

describe('validation after authorization', () => {
  const bad = async (method, path, body) => { const r = await call(method, path, actAs(perms('SCHOOL_ADMIN').concat(hr)), body); return [r.status, r.body.error?.code]; };
  const V = [400, 'VALIDATION_ERROR'];
  it('rejects mass assignment, bad contract shapes and malformed assignment input', async () => {
    expect(await bad('post', '/staff', { ...staffBody, salary: 99999 })).toEqual(V);
    expect(await bad('post', '/staff', { ...staffBody, status: 'terminated' })).toEqual(V);
    expect(await bad('post', `/staff/${SOME_ID}/status`, { status: 'suspended', effectiveDate: '2026-10-01' })).toEqual(V);
    expect(await bad('post', `/staff/${SOME_ID}/contracts`, { type: 'permanent', startDate: '2026-04-01', endDate: '2027-04-01' })).toEqual([400, 'VALIDATION_ERROR']);
    expect(await bad('post', '/staff-assignments', { staffId: SOME_ID, type: 'location', title: 'Gate', startDate: '2026-10-01' })).toEqual(V);
    expect(await bad('post', '/subject-assignments', { academicSessionId: SOME_ID, sectionId: SOME_ID, subjectId: SOME_ID, teacherStaffId: SOME_ID, classId: SOME_ID })).toEqual(V);
    expect(await bad('get', '/staff?departmentId[$ne]=x')).toEqual(V);
  });
});
