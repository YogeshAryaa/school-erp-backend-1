import { describe, it, expect, afterEach, vi } from 'vitest';
import request from 'supertest';
import app from '../../src/app.js';
import { actAs, SOME_ID } from '../helpers/actAs.js';
import { Staff } from '../../src/modules/staff/model.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';

afterEach(() => vi.restoreAllMocks());
const api = (p) => `/api/v1${p}`;
const call = (method, path, token, body) => request(app)[method](api(path)).set('authorization', token).send(body);
const perms = (key) => ROLE_TEMPLATES.find((r) => r.key === key).permissions;
const admin = perms('SCHOOL_ADMIN');

const person = { firstName: 'Asha', lastName: 'Verma', dateOfBirth: '2015-05-05', gender: 'female' };
const ENDPOINTS = [
  ['get', '/students'], ['post', '/students', person], ['get', `/students/${SOME_ID}`], ['patch', `/students/${SOME_ID}`, { firstName: 'B' }], ['delete', `/students/${SOME_ID}`],
  ['get', `/students/${SOME_ID}/enrollments`], ['post', `/students/${SOME_ID}/enrollments`, { academicSessionId: SOME_ID, classId: SOME_ID, sectionId: SOME_ID }],
  ['post', `/students/${SOME_ID}/promotions`, { outcome: 'graduated' }], ['post', `/students/${SOME_ID}/transfers`, { type: 'section_change', toSectionId: SOME_ID }],
  ['post', `/students/${SOME_ID}/withdraw`, { effectiveDate: '2026-10-01', reason: 'Relocated' }],
  ['get', `/students/${SOME_ID}/medical`], ['put', `/students/${SOME_ID}/medical`, { note: 'x', severity: 'info' }],
  ['get', `/students/${SOME_ID}/guardians`], ['post', `/students/${SOME_ID}/guardians`, { guardianId: SOME_ID, relationship: 'father' }],
  ['delete', `/students/${SOME_ID}/guardians/${SOME_ID}`], ['post', `/students/${SOME_ID}/guardians/${SOME_ID}/verify`],
  ['get', `/students/${SOME_ID}/pickup-authorizations`], ['post', `/students/${SOME_ID}/pickup-authorizations`, { name: 'Uncle', relationship: 'uncle', phone: '9876543210' }],
  ['get', '/guardians'], ['post', '/guardians', { firstName: 'P', phone: '9876543210' }], ['get', `/guardians/${SOME_ID}`], ['patch', `/guardians/${SOME_ID}`, { firstName: 'Q' }],
  ['get', '/admissions'], ['post', '/admissions', { academicSessionId: SOME_ID, requestedClassId: SOME_ID, applicant: person, guardians: [{ firstName: 'P', relationship: 'father', phone: '9876543210' }] }],
  ['get', `/admissions/${SOME_ID}`], ['post', `/admissions/${SOME_ID}/review`], ['post', `/admissions/${SOME_ID}/accept`], ['post', `/admissions/${SOME_ID}/reject`, { reason: 'No seat' }],
  ['post', `/admissions/${SOME_ID}/enroll`, { sectionId: SOME_ID }],
];

describe('student/guardian/admission endpoints deny users without the permission (403)', () => {
  it.each(ENDPOINTS)('%s %s', async (method, path, body) => {
    const res = await call(method, path, actAs(['portal.parent.access'], { scope: 'linked_children' }), body);
    expect([res.status, res.body.error?.code]).toEqual([403, 'FORBIDDEN']);
  });
});

describe('document endpoints enforce owner-type permissions in the service', () => {
  it('parent cannot list/upload/verify/download-link', async () => {
    const t = () => actAs(['portal.parent.access'], { scope: 'linked_children' });
    expect((await call('get', `/documents?ownerType=student&ownerId=${SOME_ID}`, t())).status).toBe(403);
    expect((await call('post', '/documents', t(), { ownerType: 'student', ownerId: SOME_ID, category: 'photo' })).status).toBe(403);
    expect((await call('get', `/students/${SOME_ID}/documents`, t())).status).toBe(403);
    expect((await call('get', `/admissions/${SOME_ID}/documents`, t())).status).toBe(403);
  });
  it('restricted (medical) uploads need student_documents.read_restricted even for School Admin', async () => {
    const res = await call('post', '/documents', actAs(admin), { ownerType: 'student', ownerId: SOME_ID, category: 'medical' });
    expect([res.status, res.body.error.code]).toEqual([403, 'FORBIDDEN']);
  });
  it('Gate Guard, Driver and Accountant get 403 on student documents', async () => {
    for (const k of ['GATE_GUARD', 'BUS_DRIVER', 'ACCOUNTANT']) expect((await call('get', `/students/${SOME_ID}/documents`, actAs(perms(k)))).status, k).toBe(403);
  });
});

describe('deny-by-default scoping for students', () => {
  it('a Teacher with no staff record / no assignments sees an empty list and 404 for any student id', async () => {
    vi.spyOn(Staff, 'findOne').mockReturnValue({ select: () => ({ lean: async () => null }) });
    const t = actAs(perms('TEACHER'), { scope: 'assigned_classes' });
    const list = await call('get', '/students', t);
    expect([list.status, list.body.data.students]).toEqual([200, []]);
    expect((await call('get', `/students/${SOME_ID}`, actAs(perms('TEACHER'), { scope: 'assigned_classes' }))).status).toBe(404);
  });
  it('a school-scoped permission does not leak medical data: School Admin gets 403 on /medical', async () => {
    expect((await call('get', `/students/${SOME_ID}/medical`, actAs(admin))).status).toBe(403);
  });
});

describe('validation after authorization', () => {
  const bad = async (method, path, body, p = admin) => { const r = await call(method, path, actAs(p), body); return [r.status, r.body.error?.code]; };
  const V = [400, 'VALIDATION_ERROR'];
  it('students', async () => {
    expect(await bad('post', '/students', { ...person, status: 'graduated' })).toEqual(V);
    expect(await bad('post', '/students', { ...person, admissionNumber: 'ADM-1' })).toEqual(V);
    expect(await bad('post', '/students', { ...person, dateOfBirth: '2015-02-30' })).toEqual(V);
    expect(await bad('post', '/students', { ...person, dateOfBirth: '2026-09-01' })).toEqual(V); // age implausible -> service-level, before DB
    expect(await bad('get', '/students?status[$ne]=active')).toEqual(V);
    expect(await bad('post', `/students/${SOME_ID}/withdraw`, { effectiveDate: '2026-10-01' })).toEqual(V);
    expect(await bad('post', `/students/${SOME_ID}/promotions`, { outcome: 'promoted' })).toEqual(V);
    expect(await bad('post', `/students/${SOME_ID}/transfers`, { type: 'school_exit', dateOfLeaving: '2026-10-01' })).toEqual(V);
    expect(await bad('post', `/students/${SOME_ID}/pickup-authorizations`, { name: 'U', relationship: 'x', phone: 'abc' })).toEqual(V);
    expect(await bad('get', '/students/not-an-id')).toEqual(V);
  });
  it('admissions', async () => {
    const app = { academicSessionId: SOME_ID, requestedClassId: SOME_ID, applicant: person };
    expect(await bad('post', '/admissions', { ...app, guardians: [] })).toEqual(V);
    expect(await bad('post', '/admissions', { ...app, guardians: [{ firstName: 'P', relationship: 'father', phone: '9876543210' }], status: 'accepted' })).toEqual(V);
    expect(await bad('post', `/admissions/${SOME_ID}/reject`, {})).toEqual(V);
    expect(await bad('post', `/admissions/${SOME_ID}/request-documents`, { codes: [], message: 'x' })).toEqual(V);
    expect(await bad('post', `/admissions/${SOME_ID}/enroll`, { sectionId: 'nope' })).toEqual(V);
  });
  it('guardians', async () => {
    expect(await bad('post', `/students/${SOME_ID}/guardians`, { relationship: 'father' })).toEqual(V);
    expect(await bad('post', '/guardians', { firstName: 'P', phone: '12' })).toEqual(V);
  });
});

describe('cross-school ids in the body are rejected before any work', () => {
  it('foreign schoolId on student creation', async () => {
    const res = await call('post', '/students', actAs(admin), { ...person, schoolId: '64b7f0c2a1b2c3d4e5f60002' });
    expect([res.status, res.body.error.code]).toEqual([403, 'CROSS_SCHOOL_ACCESS']);
  });
});
