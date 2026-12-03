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
import { StudentGuardian } from '../../src/modules/guardians/model.js';
import { Student } from '../../src/modules/students/model.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { hashPassword } from '../../src/shared/utils/crypto.js';

const URI = process.env.TEST_MONGODB_URI;
const PW = 'Correct-horse-9';
const PDF = Buffer.from('%PDF-1.4\n%%EOF');
const api = (p) => `/api/v1${p}`;

describe.skipIf(!URI)('Phase D against MongoDB', () => {
  let a, b, sessions, classes, sections;
  const as = (t) => ({
    get: (p) => request(app).get(api(p)).set('authorization', t),
    post: (p, body) => request(app).post(api(p)).set('authorization', t).send(body),
    patch: (p, body) => request(app).patch(api(p)).set('authorization', t).send(body),
    del: (p) => request(app).delete(api(p)).set('authorization', t),
    upload: (p, category) => request(app).post(api(p)).set('authorization', t).field('category', category).attach('file', PDF, 'doc.pdf'),
  });

  async function tenant(code) {
    const school = await School.create({ name: code, code });
    for (const t of ROLE_TEMPLATES) await Role.create({ schoolId: school._id, key: t.key, name: t.name, defaultScope: t.defaultScope, permissions: t.permissions });
    const u = await User.create({ schoolId: school._id, name: code, email: `admin@${code}.in`, passwordHash: await hashPassword(PW) });
    const role = await Role.findOne({ schoolId: school._id, key: 'SCHOOL_ADMIN' });
    await RoleAssignment.create({ schoolId: school._id, userId: u._id, roleId: role._id, grantedBy: u._id });
    const res = await request(app).post(api('/auth/login')).send({ identifier: u.email, password: PW, schoolCode: code });
    return as(`Bearer ${res.body.data.accessToken}`);
  }

  beforeAll(async () => {
    await mongoose.connect(URI);
    await mongoose.connection.dropDatabase();
    await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
    a = await tenant('alpha'); b = await tenant('beta');
    const mk = async (p, body) => (await a.post(p, body)).body.data;
    sessions = [(await mk('/academic-sessions', { name: 'AY 2026-27', startDate: '2026-04-01', endDate: '2027-03-31' })).session,
      (await mk('/academic-sessions', { name: 'AY 2027-28', startDate: '2027-04-01', endDate: '2028-03-31' })).session];
    await a.post(`/academic-sessions/${sessions[0]._id}/activate`);
    await a.post('/classes/bootstrap-defaults');
    classes = (await a.get('/classes?limit=20')).body.data.classes;
    const cls = (n) => classes.find((c) => c.gradeLevel === n);
    sections = {};
    for (const [s, g, name, cap] of [[0, 5, 'A', 2], [0, 5, 'B', 40], [1, 6, 'A', 40], [1, 5, 'A', 40]]) sections[`${s}-${g}-${name}`] = (await mk('/sections', { academicSessionId: sessions[s]._id, classId: cls(g)._id, name, capacity: cap })).section;
    await a.patch('/school/settings', { documents: { admissionRequired: [{ code: 'birth_certificate', label: 'Birth certificate', mandatory: true }] } });
  });
  afterAll(async () => { await mongoose.disconnect(); });

  const applicant = (n = 'Asha') => ({ firstName: n, lastName: 'Verma', dateOfBirth: '2016-05-05', gender: 'female' });
  const newApp = async (n) => (await a.post('/admissions', { academicSessionId: sessions[0]._id, requestedClassId: classes.find((c) => c.gradeLevel === 5)._id, applicant: applicant(n),
    guardians: [{ firstName: 'Ravi', lastName: 'Verma', relationship: 'father', phone: '9876543210' }, { firstName: 'Sita', relationship: 'mother', phone: '9876543211' }] })).body.data.application;

  it('admission -> documents -> accept -> enroll creates student, guardians, enrollment; enroll is retry-safe', async () => {
    const app1 = await newApp('Asha');
    expect(app1.applicationNumber).toMatch(/^APP-2026-\d{5}$/);
    for (const step of ['accept']) expect((await a.post(`/admissions/${app1._id}/${step}`)).status).toBe(409); // wrong state
    expect((await a.post(`/admissions/${app1._id}/review`)).status).toBe(200);
    const blocked = await a.post(`/admissions/${app1._id}/accept`);
    expect([blocked.status, blocked.body.error.code]).toEqual([409, 'DOCUMENTS_INCOMPLETE']);
    const up = await a.upload(`/admissions/${app1._id}/documents`, 'birth_certificate');
    expect(up.status).toBe(201);
    expect((await a.post(`/admissions/${app1._id}/accept`)).status).toBe(409); // uploaded but not verified
    expect((await a.post(`/documents/${up.body.data.document.id}/verify`)).status).toBe(200);
    expect((await a.post(`/admissions/${app1._id}/accept`)).status).toBe(200);
    const secA = sections['0-5-A'];
    const first = await a.post(`/admissions/${app1._id}/enroll`, { sectionId: secA._id });
    expect(first.status).toBe(201);
    const again = await a.post(`/admissions/${app1._id}/enroll`, { sectionId: secA._id });
    expect([again.body.data.alreadyEnrolled, again.body.data.studentId]).toEqual([true, first.body.data.studentId]);
    expect(await Student.countDocuments({ sourceApplicationId: app1._id })).toBe(1);
    const guardians = (await a.get(`/students/${first.body.data.studentId}/guardians`)).body.data.guardians;
    expect(guardians).toHaveLength(2);
    expect(guardians.filter((g) => g.link.isPrimary)).toHaveLength(1);
  });

  it('duplicate identities require explicit confirmation; siblings reuse the guardian record', async () => {
    const dupe = await newApp('Asha');
    await a.post(`/admissions/${dupe._id}/review`); await a.upload(`/admissions/${dupe._id}/documents`, 'birth_certificate');
    const docs = (await a.get(`/admissions/${dupe._id}/documents`)).body.data.documents;
    await a.post(`/documents/${docs[0].id}/verify`); await a.post(`/admissions/${dupe._id}/accept`);
    const blocked = await a.post(`/admissions/${dupe._id}/enroll`, { sectionId: sections['0-5-B']._id });
    expect([blocked.status, blocked.body.error.code]).toEqual([409, 'POSSIBLE_DUPLICATE']);
    const ok = await a.post(`/admissions/${dupe._id}/enroll`, { sectionId: sections['0-5-B']._id, confirmNewIdentity: true });
    expect(ok.status).toBe(201);
    const { Guardian } = await import('../../src/modules/guardians/model.js');
    expect(await Guardian.countDocuments({ phone: '9876543210' })).toBe(1); // shared with the first child
  });

  it('section capacity is enforced', async () => {
    const mk = async (n) => (await a.post('/students', { firstName: n, lastName: 'Cap', dateOfBirth: '2016-01-01', gender: 'male' })).body.data.student;
    const target = { academicSessionId: sessions[0]._id, classId: sections['0-5-A'].classId, sectionId: sections['0-5-A']._id };
    const s1 = await mk('Cap1'); const s2 = await mk('Cap2');
    expect((await a.post(`/students/${s1._id}/enrollments`, target)).status).toBe(201); // section A had 1, capacity 2
    const full = await a.post(`/students/${s2._id}/enrollments`, target);
    expect([full.status, full.body.error.code]).toEqual([409, 'SECTION_FULL']);
  });

  it('promotion preserves history, validates grade, and blocks double enrollment', async () => {
    const s = (await a.post('/students', { firstName: 'Prom', lastName: 'Otion', dateOfBirth: '2016-01-01', gender: 'male',
      enrollment: { academicSessionId: sessions[0]._id, classId: sections['0-5-B'].classId, sectionId: sections['0-5-B']._id } })).body.data.student;
    const skip = await a.post(`/students/${s._id}/promotions`, { outcome: 'promoted', toAcademicSessionId: sessions[1]._id, toClassId: classes.find((c) => c.gradeLevel === 7)._id, toSectionId: sections['1-6-A']._id });
    expect(skip.status).toBe(400);
    const done = await a.post(`/students/${s._id}/promotions`, { outcome: 'promoted', toAcademicSessionId: sessions[1]._id, toClassId: classes.find((c) => c.gradeLevel === 6)._id, toSectionId: sections['1-6-A']._id });
    expect(done.status).toBe(200);
    const history = (await a.get(`/students/${s._id}/enrollments`)).body.data.enrollments;
    expect(history.map((e) => e.status).sort()).toEqual(['active', 'promoted']);
    expect(history.find((e) => e.status === 'promoted').endDate).toBeTruthy();
  });

  it('transfer/withdraw close enrollments and make the student read-only for lifecycle actions', async () => {
    const mk = async (n) => (await a.post('/students', { firstName: n, lastName: 'Exit', dateOfBirth: '2016-01-01', gender: 'male',
      enrollment: { academicSessionId: sessions[0]._id, classId: sections['0-5-B'].classId, sectionId: sections['0-5-B']._id } })).body.data.student;
    const s = await mk('Wd');
    expect((await a.post(`/students/${s._id}/withdraw`, { effectiveDate: '2026-10-01', reason: 'Relocated' })).status).toBe(200);
    expect((await a.post(`/students/${s._id}/withdraw`, { effectiveDate: '2026-10-02', reason: 'Again' })).status).toBe(409);
    expect((await a.post(`/students/${s._id}/enrollments`, { academicSessionId: sessions[0]._id, classId: sections['0-5-B'].classId, sectionId: sections['0-5-B']._id })).status).toBe(409);
    expect((await a.del(`/students/${s._id}`)).status).toBe(200); // archive after exit
    const t = await mk('Tr');
    expect((await a.post(`/students/${t._id}/transfers`, { type: 'school_exit', dateOfLeaving: '2026-10-01', reason: 'Moved city', tcNumber: 'TC-1' })).status).toBe(200);
  });

  it('guardian links: one primary, revocation keeps history, verification is explicit', async () => {
    const s = (await a.post('/students', { firstName: 'Link', lastName: 'Test', dateOfBirth: '2016-01-01', gender: 'male' })).body.data.student;
    const g1 = await a.post(`/students/${s._id}/guardians`, { guardian: { firstName: 'G', phone: '9000000001' }, relationship: 'father' });
    const g2 = await a.post(`/students/${s._id}/guardians`, { guardian: { firstName: 'H', phone: '9000000002' }, relationship: 'mother', isPrimary: true });
    const list = (await a.get(`/students/${s._id}/guardians`)).body.data.guardians;
    expect(list.filter((x) => x.link.isPrimary).map((x) => x.guardian.firstName)).toEqual(['H']);
    expect((await a.post(`/students/${s._id}/guardians`, { guardianId: g1.body.data.guardian._id, relationship: 'father' })).status).toBe(409);
    expect((await a.post(`/students/${s._id}/guardians/${g1.body.data.link._id}/verify`)).status).toBe(200);
    expect((await a.del(`/students/${s._id}/guardians/${g2.body.data.link._id}`)).status).toBe(200);
    expect(await StudentGuardian.countDocuments({ studentId: s._id })).toBe(2); // revoked row retained
    expect((await a.get(`/students/${s._id}/guardians?includeRevoked=true`)).body.data.guardians).toHaveLength(2);
    expect((await a.get(`/students/${s._id}/guardians`)).body.data.guardians).toHaveLength(1);
  });

  it('tenant isolation: another school cannot read, change or download anything', async () => {
    const s = (await a.post('/students', { firstName: 'Iso', lastName: 'Late', dateOfBirth: '2016-01-01', gender: 'male' })).body.data.student;
    expect((await b.get(`/students/${s._id}`)).status).toBe(404);
    expect((await b.patch(`/students/${s._id}`, { firstName: 'X' })).status).toBe(404);
    expect((await b.get(`/students/${s._id}/documents`)).status).toBe(404);
    expect((await b.get('/students')).body.data.students.some((x) => x._id === s._id)).toBe(false);
    const up = await a.upload(`/students/${s._id}/documents`, 'photo');
    expect((await b.post(`/documents/${up.body.data.document.id}/download-link`)).status).toBe(404);
    const link = await a.post(`/documents/${up.body.data.document.id}/download-link`);
    expect((await request(app).get(link.body.data.url)).status).toBe(200);
  });
});
