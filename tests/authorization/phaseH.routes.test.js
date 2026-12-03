import { describe, it, expect, afterEach, vi } from 'vitest';
import request from 'supertest';
import app from '../../src/app.js';
import { actAs, SOME_ID, USER, SCHOOL } from '../helpers/actAs.js';
import { fluent } from '../helpers/fluent.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { Student } from '../../src/modules/students/model.js';
import { Guardian, StudentGuardian } from '../../src/modules/guardians/model.js';
import { SchoolClass } from '../../src/modules/classes/model.js';
import { Section } from '../../src/modules/sections/model.js';
import { Subject } from '../../src/modules/subjects/model.js';
import { Staff } from '../../src/modules/staff/model.js';
import { SubjectAssignment, ClassTeacherAssignment } from '../../src/modules/academics/model.js';
import { AcademicSession } from '../../src/modules/academicSessions/model.js';
import { Homework, HomeworkSubmission } from '../../src/modules/homework/model.js';
import { Announcement } from '../../src/modules/announcements/model.js';
import { Notification } from '../../src/modules/notifications/model.js';
import { ExamResult, Exam } from '../../src/modules/examinations/model.js';
import { FeeInvoice, FeeConcession } from '../../src/modules/fees/model.js';
import { Payment } from '../../src/modules/payments/model.js';
import { School } from '../../src/modules/schools/model.js';
import { SchoolSettings } from '../../src/modules/schools/settings.model.js';
import { Counter } from '../../src/shared/database/counter.js';
import { IdempotencyRecord } from '../../src/shared/database/idempotency.js';
import { User } from '../../src/modules/users/model.js';
import { Role } from '../../src/modules/roles/model.js';
import { RoleAssignment } from '../../src/modules/roles/assignment.model.js';
import { PasswordResetToken } from '../../src/modules/auth/resetToken.model.js';
import { Session } from '../../src/modules/auth/session.model.js';

afterEach(() => vi.restoreAllMocks());
const api = (p) => `/api/v1${p}`;
const perms = (k) => ROLE_TEMPLATES.find((r) => r.key === k).permissions;
const call = (method, path, token, body, headers = {}) => { let r = request(app)[method](api(path)).set('authorization', token); for (const [k, v] of Object.entries(headers)) r = r.set(k, v); return r.send(body); };
const SEC = '64b7f0c2a1b2c3d4e5f60aaa'; const CLS = '64b7f0c2a1b2c3d4e5f60bbb'; const OTHER = '64b7f0c2a1b2c3d4e5f60077'; const HW = '64b7f0c2a1b2c3d4e5f60c01'; const DOC = '64b7f0c2a1b2c3d4e5f60d01'; const PAY = '64b7f0c2a1b2c3d4e5f60b01'; const INV = '64b7f0c2a1b2c3d4e5f60a01';
const future = () => new Date(Date.now() + 5 * 86400000); const past = () => new Date(Date.now() - 86400000);
const child = { _id: SOME_ID, firstName: 'Asha', lastName: 'P', admissionNumber: 'ADM-1', status: 'active', current: { sectionId: SEC, classId: CLS, enrollmentId: 'enr1' }, userId: USER };

describe('every Phase H endpoint denies the wrong roles (403)', () => {
  const STAFF = [
    ['get', '/homework'], ['post', '/homework', { academicSessionId: SOME_ID, sectionId: SOME_ID, subjectId: SOME_ID, title: 'Chapter 4', dueAt: '2030-01-01T00:00:00Z' }], ['get', `/homework/${HW}`], ['patch', `/homework/${HW}`, { description: 'x' }],
    ['post', `/homework/${HW}/publish`], ['post', `/homework/${HW}/close`], ['get', `/homework/${HW}/submissions`], ['post', `/homework/${HW}/submissions/${SOME_ID}/feedback`, { feedback: 'Well done' }],
    ['get', '/announcements'], ['post', '/announcements', { title: 'Holiday', body: 'School closed', audience: { groups: ['parents'] } }], ['post', `/announcements/${SOME_ID}/publish`],
    ['post', '/portal-accounts', { kind: 'guardian', targetId: SOME_ID, email: 'a@b.in' }], ['post', '/portal-accounts/revoke', { kind: 'guardian', targetId: SOME_ID }],
  ];
  it.each(STAFF)('parent: %s %s', async (method, path, body) => {
    const res = await call(method, path, actAs(['portal.parent.access'], { scope: 'linked_children' }), body);
    expect([res.status, res.body.error?.code]).toEqual([403, 'FORBIDDEN']);
  });
  it('parents cannot use the student portal, students cannot use the parent portal, staff cannot use either', async () => {
    expect((await call('get', '/portal/student/profile', actAs(['portal.parent.access'], { scope: 'linked_children' }))).status).toBe(403);
    expect((await call('get', '/portal/parent/children', actAs(['portal.student.access'], { scope: 'own_records' }))).status).toBe(403);
    for (const k of ['TEACHER', 'ACCOUNTANT', 'SCHOOL_ADMIN', 'PRINCIPAL']) {
      expect((await call('get', '/portal/parent/children', actAs(perms(k)))).status, k).toBe(403);
      expect((await call('get', '/portal/student/profile', actAs(perms(k)))).status, k).toBe(403);
    }
  });
  it('announcements: clerks draft but cannot publish; teachers and accountants cannot touch them; only the office role provisions portal accounts', async () => {
    expect((await call('post', `/announcements/${SOME_ID}/publish`, actAs(perms('OFFICE_MANAGER')))).status).toBe(403);
    expect((await call('post', `/announcements/${SOME_ID}/schedule`, actAs(perms('OFFICE_MANAGER')), { publishAt: '2030-01-01T00:00:00Z' })).status).toBe(403);
    for (const k of ['TEACHER', 'ACCOUNTANT', 'GATE_GUARD']) expect((await call('get', '/announcements', actAs(perms(k)))).status, k).toBe(403);
    for (const k of ['TEACHER', 'PRINCIPAL', 'ACCOUNTANT']) expect((await call('post', '/portal-accounts', actAs(perms(k)), { kind: 'guardian', targetId: SOME_ID, email: 'a@b.in' })).status, k).toBe(403);
  });
  it('the notification inbox needs a login but no permission code, and is always the caller\'s own', async () => {
    expect((await request(app).get(api('/notifications'))).status).toBe(401);
    vi.spyOn(Notification, 'find').mockReturnValue(fluent([])); vi.spyOn(Notification, 'countDocuments').mockResolvedValue(3);
    const res = await call('get', '/notifications', actAs(['portal.parent.access'], { scope: 'linked_children' }));
    expect([res.status, res.body.data.unreadCount]).toEqual([200, 3]);
    expect(Notification.find.mock.calls[0][0]).toMatchObject({ schoolId: SCHOOL, userId: USER });
  });
});

describe('parent portal: only verified, linked children', () => {
  const parent = () => actAs(['portal.parent.access'], { scope: 'linked_children' });
  const link = (o = {}) => ({ studentId: SOME_ID, relationship: 'mother', canViewFees: true, canViewResults: true, ...o });
  const stubLinks = (links) => { vi.spyOn(Guardian, 'find').mockReturnValue(fluent([{ _id: 'g1' }])); vi.spyOn(StudentGuardian, 'find').mockReturnValue(fluent(links)); };
  const stubChild = () => vi.spyOn(Student, 'findOne').mockReturnValue(fluent(child));

  it('lists only children reached through an ACTIVE, VERIFIED link', async () => {
    stubLinks([link()]); vi.spyOn(Student, 'find').mockReturnValue(fluent([child])); vi.spyOn(SchoolClass, 'find').mockReturnValue(fluent([{ _id: CLS, name: 'Class 5' }])); vi.spyOn(Section, 'find').mockReturnValue(fluent([{ _id: SEC, name: 'A' }]));
    const res = await call('get', '/portal/parent/children', parent());
    expect(res.status).toBe(200); expect(res.body.data.children).toEqual([expect.objectContaining({ name: 'Asha P', className: 'Class 5', sectionName: 'A', relationship: 'mother' })]);
    expect(StudentGuardian.find.mock.calls[0][0]).toMatchObject({ active: true, verifiedAt: { $ne: null } });
  });
  it('another family\'s child, an unverified/revoked link, and a guardian with no links are all 404', async () => {
    stubLinks([link()]); stubChild();
    expect((await call('get', `/portal/parent/children/${OTHER}`, parent())).status).toBe(404);
    expect((await call('get', `/portal/parent/children/${OTHER}/attendance`, parent())).status).toBe(404);
    expect((await call('get', `/portal/parent/children/${OTHER}/fee-account`, parent())).status).toBe(404);
    vi.restoreAllMocks(); stubLinks([]); stubChild();
    expect((await call('get', `/portal/parent/children/${SOME_ID}`, parent())).status).toBe(404); // link revoked or never verified
    expect((await call('get', `/portal/parent/children/${SOME_ID}/homework`, parent())).status).toBe(404);
  });
  it('results need canViewResults and fees need canViewFees, per relationship', async () => {
    stubLinks([link({ canViewResults: false, canViewFees: false })]); stubChild();
    for (const p of ['results', `report-cards/${SOME_ID}`, 'fee-account']) { const res = await call('get', `/portal/parent/children/${SOME_ID}/${p}`, parent()); expect([res.status, res.body.error.code], p).toEqual([403, 'FORBIDDEN']); }
    expect((await call('post', `/portal/parent/children/${SOME_ID}/payments/checkout`, parent(), { items: [{ invoiceId: INV }] }, { 'idempotency-key': 'key-12345678' })).status).toBe(403);
  });
  it('the child profile exposes permitted fields only (no medical data, no internals)', async () => {
    stubLinks([link()]); vi.spyOn(Student, 'findOne').mockReturnValue(fluent({ ...child, medicalAlert: { note: 'secret' }, dedupeKey: 'x', contact: { phone: '999' } }));
    vi.spyOn(SchoolClass, 'find').mockReturnValue(fluent([])); vi.spyOn(Section, 'find').mockReturnValue(fluent([])); vi.spyOn(Student, 'find').mockReturnValue(fluent([child]));
    const res = await call('get', `/portal/parent/children/${SOME_ID}`, parent());
    expect(res.status).toBe(200); expect(JSON.stringify(res.body)).not.toMatch(/secret|dedupeKey|medical|"phone"/); expect(res.body.data.profile).toMatchObject({ firstName: 'Asha', admissionNumber: 'ADM-1' });
    expect(Student.findOne.mock.calls[0][0]).toMatchObject({ _id: SOME_ID, schoolId: SCHOOL, status: { $ne: 'archived' } });
  });
  it('homework shown to a parent is the child\'s CURRENT section, published or closed only', async () => {
    stubLinks([link()]); stubChild(); vi.spyOn(Homework, 'find').mockReturnValue(fluent([])); vi.spyOn(HomeworkSubmission, 'find').mockReturnValue(fluent([])); vi.spyOn(Subject, 'find').mockReturnValue(fluent([]));
    expect((await call('get', `/portal/parent/children/${SOME_ID}/homework`, parent())).status).toBe(200);
    expect(Homework.find.mock.calls[0][0]).toMatchObject({ schoolId: SCHOOL, sectionId: SEC, status: { $in: ['published', 'closed'] } });
  });
  it('results come only from stored (published) results of this child', async () => {
    stubLinks([link()]); stubChild(); vi.spyOn(ExamResult, 'find').mockReturnValue(fluent([])); vi.spyOn(Exam, 'find').mockReturnValue(fluent([]));
    expect((await call('get', `/portal/parent/children/${SOME_ID}/results`, parent())).status).toBe(200);
    expect(ExamResult.find.mock.calls[0][0]).toEqual({ schoolId: SCHOOL, studentId: SOME_ID });
  });
  it('a payment is reachable only through the child it belongs to', async () => {
    stubLinks([link()]); stubChild(); vi.spyOn(Payment, 'exists').mockResolvedValue(null);
    expect((await call('get', `/portal/parent/children/${SOME_ID}/payments/${PAY}`, parent())).status).toBe(404);
    expect((await call('get', `/portal/parent/children/${SOME_ID}/payments/${PAY}/receipt`, parent())).status).toBe(404);
    expect(Payment.exists.mock.calls[0][0]).toEqual({ _id: PAY, schoolId: SCHOOL, studentId: SOME_ID });
  });
  it('online checkout is for the URL child only; the body cannot name another student, a total or a status', async () => {
    stubLinks([link()]); stubChild();
    vi.spyOn(School, 'findById').mockReturnValue(fluent({ timezone: 'Asia/Kolkata' })); vi.spyOn(Counter, 'findOneAndUpdate').mockReturnValue({ lean: async () => ({ seq: 1 }) }); vi.spyOn(SchoolSettings, 'findOne').mockReturnValue(fluent(null));
    const store = new Map(); vi.spyOn(IdempotencyRecord, 'create').mockImplementation(async (r) => { store.set(r.key, r); return r; }); vi.spyOn(IdempotencyRecord, 'updateOne').mockResolvedValue({}); vi.spyOn(IdempotencyRecord, 'deleteOne').mockResolvedValue({});
    vi.spyOn(FeeInvoice, 'find').mockReturnValue(fluent([{ _id: INV, studentId: SOME_ID, status: 'issued', totalPaise: 90_000, paidPaise: 10_000 }]));
    vi.spyOn(Payment, 'create').mockImplementation(async (d) => ({ _id: PAY, ...d })); vi.spyOn(Payment, 'updateOne').mockResolvedValue({});
    const h = { 'idempotency-key': 'key-12345678' };
    expect((await call('post', `/portal/parent/children/${SOME_ID}/payments/checkout`, parent(), { studentId: OTHER, items: [{ invoiceId: INV }] }, h)).status).toBe(400);
    expect((await call('post', `/portal/parent/children/${SOME_ID}/payments/checkout`, parent(), { items: [{ invoiceId: INV }], amountPaise: 1 }, h)).status).toBe(400);
    expect((await call('post', `/portal/parent/children/${SOME_ID}/payments/checkout`, parent(), { items: [{ invoiceId: INV }] })).status).toBe(400); // idempotency key required
    const ok = await call('post', `/portal/parent/children/${SOME_ID}/payments/checkout`, parent(), { items: [{ invoiceId: INV }] }, h);
    expect([ok.status, ok.body.data.amountPaise]).toEqual([201, 80_000]);
    expect(Payment.create.mock.calls[0][0]).toMatchObject({ studentId: SOME_ID, method: 'online', amountPaise: 80_000, recordedBy: USER });
  });
});

describe('student portal: the logged-in student only', () => {
  const me = () => actAs(['portal.student.access'], { scope: 'own_records' });
  const stubMe = (s = child) => vi.spyOn(Student, 'findOne').mockReturnValue(fluent(s));
  const hw = (o = {}) => ({ _id: HW, schoolId: SCHOOL, sectionId: SEC, status: 'published', dueAt: future(), allowLate: true, ...o });
  const stubSubmit = (homework, existing = null) => {
    vi.spyOn(Homework, 'findOne').mockResolvedValue(homework); vi.spyOn(HomeworkSubmission, 'findOne').mockResolvedValue(existing); vi.spyOn(SchoolSettings, 'findOne').mockReturnValue(fluent(null));
    vi.spyOn(HomeworkSubmission, 'create').mockImplementation(async (d) => ({ _id: 'sub1', revision: 1, status: 'submitted', ...d }));
  };
  it('is resolved from the login, never from the URL; no student record means 404', async () => {
    stubMe(); vi.spyOn(Student, 'find').mockReturnValue(fluent([child])); vi.spyOn(SchoolClass, 'find').mockReturnValue(fluent([])); vi.spyOn(Section, 'find').mockReturnValue(fluent([]));
    expect((await call('get', '/portal/student/profile', me())).status).toBe(200);
    expect(Student.findOne.mock.calls[0][0]).toEqual({ schoolId: SCHOOL, userId: USER, status: 'active' });
    vi.restoreAllMocks(); stubMe(null);
    expect((await call('get', '/portal/student/profile', me())).status).toBe(404);
  });
  it('submissions are accepted only for homework of the student\'s current section, and the filter says so', async () => {
    stubMe(); stubSubmit(hw());
    const ok = await call('post', `/portal/student/homework/${HW}/submissions`, me(), { text: 'My answer' });
    expect([ok.status, ok.body.data.submission.late]).toEqual([201, false]);
    expect(Homework.findOne.mock.calls[0][0]).toMatchObject({ _id: HW, schoolId: SCHOOL, sectionId: SEC, status: { $in: ['published', 'closed'] } });
    expect(HomeworkSubmission.create.mock.calls[0][0]).toMatchObject({ studentId: SOME_ID, homeworkId: HW, enrollmentId: 'enr1' });
    vi.restoreAllMocks(); stubMe(); stubSubmit(null); // other section / unpublished
    expect((await call('post', `/portal/student/homework/${HW}/submissions`, actAs(['portal.student.access'], { scope: 'own_records' }), { text: 'x' })).status).toBe(404);
    expect(HomeworkSubmission.create).not.toHaveBeenCalled();
  });
  it('late rules: allowed when the homework and school allow it (flagged late), refused otherwise', async () => {
    stubMe(); stubSubmit(hw({ dueAt: past() }));
    const late = await call('post', `/portal/student/homework/${HW}/submissions`, me(), { text: 'Sorry, late' });
    expect([late.status, late.body.data.submission.late]).toEqual([201, true]);
    vi.restoreAllMocks(); stubMe(); stubSubmit(hw({ dueAt: past(), allowLate: false }));
    expect((await call('post', `/portal/student/homework/${HW}/submissions`, actAs(['portal.student.access'], { scope: 'own_records' }), { text: 'x' })).body.error.code).toBe('SUBMISSION_CLOSED');
    vi.restoreAllMocks(); stubMe(); stubSubmit(hw({ status: 'closed' }));
    expect((await call('post', `/portal/student/homework/${HW}/submissions`, actAs(['portal.student.access'], { scope: 'own_records' }), { text: 'x' })).body.error.code).toBe('HOMEWORK_NOT_OPEN');
  });
  it('a graded submission is locked; a resubmission is a guarded revision; the student id cannot be supplied', async () => {
    stubMe(); stubSubmit(hw(), { _id: 'sub1', status: 'graded' });
    expect((await call('post', `/portal/student/homework/${HW}/submissions`, me(), { text: 'again' })).body.error.code).toBe('ALREADY_GRADED');
    vi.restoreAllMocks(); stubMe(); stubSubmit(hw(), { _id: 'sub1', status: 'submitted', late: false });
    vi.spyOn(HomeworkSubmission, 'findOneAndUpdate').mockResolvedValue({ _id: 'sub1', status: 'submitted', revision: 2, late: false, lastSubmittedAt: new Date() });
    const rev = await call('post', `/portal/student/homework/${HW}/submissions`, actAs(['portal.student.access'], { scope: 'own_records' }), { text: 'better answer' });
    expect([rev.status, rev.body.data.submission.revision]).toEqual([201, 2]);
    expect(HomeworkSubmission.findOneAndUpdate.mock.calls[0][0]).toEqual({ _id: 'sub1', status: 'submitted' }); // cannot overwrite a submission graded meanwhile
    expect(HomeworkSubmission.findOneAndUpdate.mock.calls[0][1].$inc).toEqual({ revision: 1 });
    HomeworkSubmission.findOneAndUpdate.mockResolvedValue(null);
    expect((await call('post', `/portal/student/homework/${HW}/submissions`, actAs(['portal.student.access'], { scope: 'own_records' }), { text: 'x' })).body.error.code).toBe('VERSION_CONFLICT');
    expect((await call('post', `/portal/student/homework/${HW}/submissions`, actAs(['portal.student.access'], { scope: 'own_records' }), { text: 'x', studentId: OTHER })).status).toBe(400);
    expect((await call('post', `/portal/student/homework/${HW}/submissions`, actAs(['portal.student.access'], { scope: 'own_records' }), { text: '' })).status).toBe(400);
  });
  it('attachments need an existing submission', async () => {
    stubMe(); stubSubmit(hw());
    const res = await request(app).post(api(`/portal/student/homework/${HW}/submission/documents`)).set('authorization', me()).attach('file', Buffer.from('%PDF-1.4 x'), { filename: 'a.pdf' });
    expect([res.status, res.body.error.code]).toEqual([409, 'NO_SUBMISSION']);
  });
  it('fee information is hidden from students unless the school switches it on', async () => {
    stubMe(); vi.spyOn(SchoolSettings, 'findOne').mockReturnValue(fluent({ portal: { studentCanViewFees: false } }));
    expect((await call('get', '/portal/student/fees', me())).status).toBe(403);
    vi.restoreAllMocks(); stubMe(); vi.spyOn(SchoolSettings, 'findOne').mockReturnValue(fluent({ portal: { studentCanViewFees: true } }));
    vi.spyOn(School, 'findById').mockReturnValue(fluent({ timezone: 'Asia/Kolkata' })); vi.spyOn(FeeInvoice, 'find').mockReturnValue(fluent([])); vi.spyOn(Payment, 'find').mockReturnValue(fluent([])); vi.spyOn(FeeConcession, 'find').mockReturnValue(fluent([]));
    expect((await call('get', '/portal/student/fees', actAs(['portal.student.access'], { scope: 'own_records' }))).status).toBe(200);
  });
});

describe('homework (staff)', () => {
  const teacher = () => actAs(perms('TEACHER'), { scope: 'assigned_classes' }); const admin = () => actAs(perms('SCHOOL_ADMIN'));
  const body = { academicSessionId: SOME_ID, sectionId: SEC, subjectId: SOME_ID, title: 'Chapter 4 exercises', dueAt: future().toISOString() };
  const stubCreate = (ownStaff = 'staff1') => {
    vi.spyOn(AcademicSession, 'findOne').mockReturnValue(fluent({ _id: SOME_ID, status: 'active' })); vi.spyOn(Section, 'findOne').mockReturnValue(fluent({ _id: SEC, classId: CLS }));
    vi.spyOn(Subject, 'exists').mockResolvedValue({ _id: SOME_ID }); vi.spyOn(SubjectAssignment, 'findOne').mockReturnValue(fluent({ teacherStaffId: 'staff1' }));
    vi.spyOn(Staff, 'findOne').mockReturnValue(fluent({ _id: ownStaff })); vi.spyOn(Homework, 'create').mockImplementation(async (d) => ({ _id: HW, ...d, toObject() { return { ...d, _id: HW }; } }));
  };
  it('only the assigned subject teacher (or a school-wide holder) can create; class, teacher and school come from the server', async () => {
    stubCreate('staff1');
    const ok = await call('post', '/homework', teacher(), body);
    expect(ok.status).toBe(201);
    expect(Homework.create.mock.calls[0][0]).toMatchObject({ schoolId: SCHOOL, classId: CLS, teacherStaffId: 'staff1', createdBy: USER });
    vi.restoreAllMocks(); stubCreate('someoneElse');
    expect((await call('post', '/homework', actAs(perms('TEACHER'), { scope: 'assigned_classes' }), body)).status).toBe(403);
    expect(Homework.create).not.toHaveBeenCalled();
    vi.restoreAllMocks(); stubCreate(); expect((await call('post', '/homework', actAs(perms('SCHOOL_ADMIN')), body)).status).toBe(201);
  });
  it('refuses when nobody is assigned, when the due date is past, and extra fields', async () => {
    stubCreate(); SubjectAssignment.findOne.mockReturnValue(fluent(null));
    expect((await call('post', '/homework', admin(), body)).body.error.code).toBe('NO_ASSIGNED_TEACHER');
    vi.restoreAllMocks(); stubCreate();
    expect((await call('post', '/homework', actAs(perms('SCHOOL_ADMIN')), { ...body, dueAt: past().toISOString() })).status).toBe(400);
    expect((await call('post', '/homework', actAs(perms('SCHOOL_ADMIN')), { ...body, teacherStaffId: OTHER })).status).toBe(400);
  });
  const doc = (o = {}) => ({ _id: HW, schoolId: SCHOOL, sectionId: SEC, classId: CLS, teacherStaffId: 'staff1', status: 'published', dueAt: future(), maxMarks: 10, set: vi.fn(), save: vi.fn(), toObject() { return { ...this }; }, ...o });
  const stubTeacherScope = () => { vi.spyOn(Staff, 'findOne').mockReturnValue(fluent({ _id: 'staff1' })); vi.spyOn(SubjectAssignment, 'distinct').mockResolvedValue([SEC]); vi.spyOn(ClassTeacherAssignment, 'distinct').mockResolvedValue([]); };
  it('published homework: description and later due date only; closed is read-only', async () => {
    stubTeacherScope(); vi.spyOn(Homework, 'findOne').mockResolvedValue(doc());
    expect((await call('patch', `/homework/${HW}`, teacher(), { title: 'New title' })).body.error.code).toBe('HOMEWORK_PUBLISHED');
    expect((await call('patch', `/homework/${HW}`, actAs(perms('TEACHER'), { scope: 'assigned_classes' }), { dueAt: new Date(Date.now() + 86400000).toISOString() })).body.error.code).toBe('HOMEWORK_PUBLISHED'); // earlier than current due date
    expect((await call('patch', `/homework/${HW}`, actAs(perms('TEACHER'), { scope: 'assigned_classes' }), { description: 'Clarified question 3' })).status).toBe(200);
    vi.restoreAllMocks(); stubTeacherScope(); vi.spyOn(Homework, 'findOne').mockResolvedValue(doc({ status: 'closed' }));
    expect((await call('patch', `/homework/${HW}`, actAs(perms('TEACHER'), { scope: 'assigned_classes' }), { description: 'x' })).body.error.code).toBe('HOMEWORK_LOCKED');
  });
  it('a teacher cannot change a colleague\'s homework or see homework outside their sections', async () => {
    stubTeacherScope(); vi.spyOn(Homework, 'findOne').mockResolvedValue(doc({ teacherStaffId: 'colleague' }));
    const res = await call('patch', `/homework/${HW}`, teacher(), { description: 'x' });
    expect([res.status, res.body.error.code]).toEqual([403, 'FORBIDDEN']);
    vi.restoreAllMocks(); stubTeacherScope(); vi.spyOn(Homework, 'findOne').mockResolvedValue(doc({ sectionId: '64b7f0c2a1b2c3d4e5f60ddd', classId: '64b7f0c2a1b2c3d4e5f60eee' }));
    expect((await call('get', `/homework/${HW}`, actAs(perms('TEACHER'), { scope: 'assigned_classes' }))).status).toBe(404);
  });
  it('invalid lifecycle moves are refused, and publishing needs a future due date', async () => {
    stubTeacherScope(); vi.spyOn(Homework, 'findOne').mockResolvedValue(doc({ status: 'closed' }));
    expect((await call('post', `/homework/${HW}/publish`, teacher())).body.error.code).toBe('INVALID_STATE_TRANSITION');
    vi.restoreAllMocks(); stubTeacherScope(); vi.spyOn(Homework, 'findOne').mockResolvedValue(doc({ status: 'draft', dueAt: past() }));
    expect((await call('post', `/homework/${HW}/publish`, actAs(perms('TEACHER'), { scope: 'assigned_classes' }))).status).toBe(400);
  });
  it('feedback marks must respect the homework maximum; grading marks on unmarked homework is refused', async () => {
    stubTeacherScope(); vi.spyOn(Homework, 'findOne').mockResolvedValue(doc());
    const over = await call('post', `/homework/${HW}/submissions/${SOME_ID}/feedback`, teacher(), { feedback: 'Great work', marks: 11 });
    expect([over.status, over.body.error.details[0].message]).toEqual([400, 'Marks cannot exceed the maximum (10)']);
    vi.restoreAllMocks(); stubTeacherScope(); vi.spyOn(Homework, 'findOne').mockResolvedValue(doc({ maxMarks: null }));
    expect((await call('post', `/homework/${HW}/submissions/${SOME_ID}/feedback`, actAs(perms('TEACHER'), { scope: 'assigned_classes' }), { feedback: 'Great work', marks: 5 })).body.error.details[0].message).toMatch(/no marks/);
  });
  it('listing is limited to the teacher\'s sections at query level', async () => {
    stubTeacherScope(); vi.spyOn(Homework, 'find').mockReturnValue(fluent([])); vi.spyOn(Homework, 'countDocuments').mockResolvedValue(0);
    expect((await call('get', '/homework', teacher())).status).toBe(200);
    expect(Homework.find.mock.calls[0][0].$and[0].$or[0]).toEqual({ sectionId: { $in: [SEC] } });
  });
});

describe('announcements', () => {
  const pri = () => actAs(perms('PRINCIPAL')); const clerk = () => actAs(perms('OFFICE_MANAGER'));
  const ann = (o = {}) => ({ _id: SOME_ID, schoolId: SCHOOL, status: 'draft', audience: { groups: ['parents'] }, set: vi.fn(), save: vi.fn(), toObject() { return { ...this }; }, ...o });
  it('validates audience references and creates drafts', async () => {
    vi.spyOn(SchoolClass, 'countDocuments').mockResolvedValue(0); const create = vi.spyOn(Announcement, 'create');
    const bad = await call('post', '/announcements', clerk(), { title: 'Holiday', body: 'School is closed on Friday', audience: { groups: ['parents'], classIds: [OTHER] } });
    expect([bad.status, bad.body.error.details[0].path]).toEqual([400, 'audience.classIds']); expect(create).not.toHaveBeenCalled();
    vi.restoreAllMocks(); vi.spyOn(SchoolClass, 'countDocuments').mockResolvedValue(1); vi.spyOn(Announcement, 'create').mockImplementation(async (d) => ({ _id: SOME_ID, ...d, toObject() { return { ...d, _id: SOME_ID }; } }));
    const ok = await call('post', '/announcements', actAs(perms('OFFICE_MANAGER')), { title: 'Holiday', body: 'School is closed on Friday', audience: { groups: ['parents'], classIds: [OTHER] } });
    expect([ok.status, ok.body.data.announcement.status]).toEqual([201, undefined]); expect(Announcement.create.mock.calls[0][0]).toMatchObject({ schoolId: SCHOOL, createdBy: USER });
  });
  it('published announcements cannot be edited, republished or rescheduled; invalid claims are 409', async () => {
    vi.spyOn(Announcement, 'findOne').mockResolvedValue(ann({ status: 'published' }));
    expect((await call('patch', `/announcements/${SOME_ID}`, clerk(), { title: 'Changed title' })).body.error.code).toBe('ANNOUNCEMENT_LOCKED');
    expect((await call('post', `/announcements/${SOME_ID}/publish`, pri())).body.error.code).toBe('ALREADY_PUBLISHED');
    vi.restoreAllMocks(); vi.spyOn(Announcement, 'findOne').mockResolvedValue(ann({ status: 'archived' }));
    expect((await call('post', `/announcements/${SOME_ID}/publish`, actAs(perms('PRINCIPAL')))).body.error.code).toBe('INVALID_STATE_TRANSITION');
    vi.restoreAllMocks(); vi.spyOn(Announcement, 'findOne').mockResolvedValue(ann()); vi.spyOn(Announcement, 'findOneAndUpdate').mockResolvedValue(null);
    expect((await call('post', `/announcements/${SOME_ID}/publish`, actAs(perms('PRINCIPAL')))).body.error.code).toBe('VERSION_CONFLICT');
    expect((await call('post', `/announcements/${SOME_ID}/schedule`, actAs(perms('PRINCIPAL')), { publishAt: past().toISOString() })).status).toBe(400);
  });
});

describe('portal accounts', () => {
  const office = () => actAs(perms('OFFICE_MANAGER'));
  const req = { kind: 'guardian', targetId: SOME_ID, email: 'meera@example.com' };
  function stub({ target = { _id: SOME_ID, firstName: 'Meera', lastName: 'Patel', status: 'active', notificationPreferences: { language: 'hi' } }, role = { _id: 'role1' }, claim = { _id: SOME_ID } } = {}) {
    vi.spyOn(Guardian, 'findOne').mockReturnValue(Promise.resolve(target)); vi.spyOn(Role, 'findOne').mockReturnValue(fluent(role));
    vi.spyOn(User, 'create').mockImplementation(async (d) => ({ _id: 'newUser', ...d, toObject() { return d; } })); vi.spyOn(User, 'deleteOne').mockResolvedValue({});
    vi.spyOn(Guardian, 'findOneAndUpdate').mockResolvedValue(claim); vi.spyOn(Guardian, 'updateOne').mockResolvedValue({});
    vi.spyOn(RoleAssignment, 'create').mockResolvedValue({}); vi.spyOn(PasswordResetToken, 'updateMany').mockResolvedValue({}); vi.spyOn(PasswordResetToken, 'create').mockResolvedValue({});
  }
  it('creates an invited login, links it, and assigns ONLY the portal role', async () => {
    stub();
    const res = await call('post', '/portal-accounts', office(), req);
    expect([res.status, res.body.data.role]).toEqual([201, 'PARENT']);
    expect(User.create.mock.calls[0][0]).toMatchObject({ schoolId: SCHOOL, email: 'meera@example.com', status: 'invited', preferredLanguage: 'hi', name: 'Meera Patel' });
    expect(RoleAssignment.create).toHaveBeenCalledWith({ schoolId: SCHOOL, userId: 'newUser', roleId: 'role1', scope: { type: 'linked_children' }, grantedBy: USER });
    expect(Guardian.findOneAndUpdate.mock.calls[0][0]).toMatchObject({ _id: SOME_ID, schoolId: SCHOOL, userId: null }); // null matches a guardian whose userId was never set OR is stored as null (the schema default)
  });
  it('refuses duplicates, taken emails, missing roles, and the role body field', async () => {
    stub({ target: { _id: SOME_ID, status: 'active', userId: 'existing', firstName: 'M' } });
    expect((await call('post', '/portal-accounts', office(), req)).body.error.code).toBe('ALREADY_LINKED');
    vi.restoreAllMocks(); stub(); User.create.mockRejectedValue(Object.assign(new Error('dup'), { code: 11000 }));
    expect((await call('post', '/portal-accounts', actAs(perms('OFFICE_MANAGER')), req)).body.error.code).toBe('EMAIL_IN_USE');
    vi.restoreAllMocks(); stub({ role: null });
    expect((await call('post', '/portal-accounts', actAs(perms('OFFICE_MANAGER')), req)).body.error.code).toBe('ROLE_MISSING');
    expect((await call('post', '/portal-accounts', actAs(perms('OFFICE_MANAGER')), { ...req, role: 'SCHOOL_ADMIN' })).status).toBe(400);
    expect((await call('post', '/portal-accounts', actAs(perms('OFFICE_MANAGER')), { ...req, kind: 'teacher' })).status).toBe(400);
  });
  it('undoes everything when it loses a race or the role assignment fails', async () => {
    stub({ claim: null });
    expect((await call('post', '/portal-accounts', office(), req)).body.error.code).toBe('ALREADY_LINKED'); expect(User.deleteOne).toHaveBeenCalledWith({ _id: 'newUser' });
    vi.restoreAllMocks(); stub(); RoleAssignment.create.mockRejectedValue(new Error('db'));
    expect((await call('post', '/portal-accounts', actAs(perms('OFFICE_MANAGER')), req)).status).toBe(500);
    expect(User.deleteOne).toHaveBeenCalledWith({ _id: 'newUser' }); expect(Guardian.updateOne).toHaveBeenCalledWith({ _id: SOME_ID }, { $unset: { userId: 1 } });
  });
  it('students get the STUDENT role scoped to their own records', async () => {
    vi.spyOn(Student, 'findOne').mockReturnValue(Promise.resolve({ _id: SOME_ID, firstName: 'Asha', lastName: 'P', status: 'active' })); vi.spyOn(Role, 'findOne').mockReturnValue(fluent({ _id: 'role2' }));
    vi.spyOn(User, 'create').mockImplementation(async (d) => ({ _id: 'u2', ...d })); vi.spyOn(Student, 'findOneAndUpdate').mockResolvedValue({}); vi.spyOn(RoleAssignment, 'create').mockResolvedValue({}); vi.spyOn(PasswordResetToken, 'updateMany').mockResolvedValue({}); vi.spyOn(PasswordResetToken, 'create').mockResolvedValue({});
    const res = await call('post', '/portal-accounts', office(), { kind: 'student', targetId: SOME_ID, email: 'asha@example.com' });
    expect([res.status, res.body.data.role]).toEqual([201, 'STUDENT']); expect(RoleAssignment.create.mock.calls[0][0].scope).toEqual({ type: 'own_records' });
  });
  it('revoking disables the login and ends every session immediately', async () => {
    vi.spyOn(Guardian, 'findOne').mockReturnValue(fluent({ userId: 'gu1' })); const upd = vi.spyOn(User, 'updateOne').mockResolvedValue({ modifiedCount: 1 }); const sess = vi.spyOn(Session, 'updateMany').mockResolvedValue({ modifiedCount: 2 });
    const res = await call('post', '/portal-accounts/revoke', office(), { kind: 'guardian', targetId: SOME_ID });
    expect(res.status).toBe(200); expect(upd.mock.calls[0][1]).toEqual({ $set: { status: 'disabled' } });
    expect(sess.mock.calls[0][0]).toMatchObject({ userId: 'gu1', revokedAt: null }); expect(sess.mock.calls[0][1].$set.revokedReason).toBe('portal_access_revoked');
    vi.restoreAllMocks(); vi.spyOn(Guardian, 'findOne').mockReturnValue(fluent({}));
    expect((await call('post', '/portal-accounts/revoke', actAs(perms('OFFICE_MANAGER')), { kind: 'guardian', targetId: SOME_ID })).status).toBe(404);
  });
});

describe('notification inbox is private', () => {
  const any = () => actAs(['portal.parent.access'], { scope: 'linked_children' });
  it('marking another user\'s notification as read is 404 (the filter includes the caller)', async () => {
    vi.spyOn(Notification, 'findOneAndUpdate').mockReturnValue(fluent(null));
    expect((await call('post', `/notifications/${SOME_ID}/read`, any())).status).toBe(404);
    expect(Notification.findOneAndUpdate.mock.calls[0][0]).toEqual({ _id: SOME_ID, schoolId: SCHOOL, userId: USER });
  });
  it('mark-all and preferences only ever touch the caller; preference bodies are strict', async () => {
    const upd = vi.spyOn(Notification, 'updateMany').mockResolvedValue({ modifiedCount: 4 });
    expect((await call('post', '/notifications/read-all', any())).body.data.marked).toBe(4); expect(upd.mock.calls[0][0]).toEqual({ schoolId: SCHOOL, userId: USER, readAt: null });
    expect((await call('put', '/notifications/preferences', actAs(['portal.parent.access']), { email: false, role: 'admin' })).status).toBe(400);
    expect((await call('put', '/notifications/preferences', actAs(['portal.parent.access']), {})).status).toBe(400);
  });
});
