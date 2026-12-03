// REQUIRES a real MongoDB: TEST_MONGODB_URI=mongodb://localhost:27017/erp_test npm test
// Skipped when TEST_MONGODB_URI is unset. NOT executed in the build environment (no MongoDB available).
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import app from '../../src/app.js';
import { School } from '../../src/modules/schools/model.js';
import { User } from '../../src/modules/users/model.js';
import { Role } from '../../src/modules/roles/model.js';
import { RoleAssignment } from '../../src/modules/roles/assignment.model.js';
import { PasswordResetToken } from '../../src/modules/auth/resetToken.model.js';
import { Notification, NotificationDelivery } from '../../src/modules/notifications/model.js';
import { Announcement } from '../../src/modules/announcements/model.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { hashPassword, randomToken, sha256 } from '../../src/shared/utils/crypto.js';
import { processDeliveries } from '../../src/modules/notifications/service.js';
import { publishDueAnnouncements } from '../../src/modules/announcements/service.js';
import * as providers from '../../src/modules/notifications/providers.js';

const URI = process.env.TEST_MONGODB_URI;
const PW = 'Correct-horse-9';
const api = (p) => `/api/v1${p}`;
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

describe.skipIf(!URI)('Phase H against MongoDB', () => {
  let school, admin, office, principal, teacher, session, section, subject, kids = {}, parentTok, studentTok, parentUser, studentUser;
  const as = (t) => ({
    get: (p) => request(app).get(api(p)).set('authorization', t), post: (p, b, h = {}) => { let r = request(app).post(api(p)).set('authorization', t); for (const [k, v] of Object.entries(h)) r = r.set(k, v); return r.send(b); },
    patch: (p, b) => request(app).patch(api(p)).set('authorization', t).send(b), put: (p, b) => request(app).put(api(p)).set('authorization', t).send(b),
  });
  const login = async (email, password = PW) => `Bearer ${(await request(app).post(api('/auth/login')).send({ identifier: email, password, schoolCode: 'alpha' })).body.data.accessToken}`;
  const activate = async (email, password = PW) => { // simulate the emailed activation link
    const u = await User.findOne({ email }); const token = randomToken(32);
    await PasswordResetToken.create({ schoolId: school._id, userId: u._id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 60000) });
    expect((await request(app).post(api('/auth/reset-password')).send({ token, newPassword: password })).status).toBe(200);
    return u;
  };

  beforeAll(async () => {
    await mongoose.connect(URI); await mongoose.connection.dropDatabase();
    await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
    school = await School.create({ name: 'alpha', code: 'alpha' });
    const roles = {}; for (const t of ROLE_TEMPLATES) roles[t.key] = await Role.create({ schoolId: school._id, key: t.key, name: t.name, defaultScope: t.defaultScope, permissions: t.permissions });
    const mk = async (email, key) => { const u = await User.create({ schoolId: school._id, name: email, email, passwordHash: await hashPassword(PW) }); await RoleAssignment.create({ schoolId: school._id, userId: u._id, roleId: roles[key]._id, scope: { type: roles[key].defaultScope }, grantedBy: u._id }); return u; };
    await mk('admin@alpha.in', 'SCHOOL_ADMIN'); await mk('office@alpha.in', 'OFFICE_MANAGER'); await mk('principal@alpha.in', 'PRINCIPAL'); const tu = await mk('teacher@alpha.in', 'TEACHER'); await mk('hr@alpha.in', 'HR_MANAGER');
    admin = as(await login('admin@alpha.in')); office = as(await login('office@alpha.in')); principal = as(await login('principal@alpha.in')); const hr = as(await login('hr@alpha.in'));
    await admin.patch('/school/settings', { calendar: { weeklyOffDays: [] } });
    session = (await admin.post('/academic-sessions', { name: 'AY portal', startDate: day(-30), endDate: day(330) })).body.data.session; await admin.post(`/academic-sessions/${session._id}/activate`);
    await admin.post('/classes/bootstrap-defaults'); await hr.post('/job-roles/bootstrap-defaults');
    const cls = (await admin.get('/classes?gradeLevel=5')).body.data.classes[0];
    section = (await admin.post('/sections', { academicSessionId: session._id, classId: cls._id, name: 'A' })).body.data.section;
    subject = (await admin.post('/subjects', { code: 'MATH', name: 'Maths' })).body.data.subject;
    const teacherRole = (await hr.get('/job-roles?q=TEACHER')).body.data.jobRoles.find((r) => r.code === 'TEACHER');
    const staff = (await hr.post('/staff', { firstName: 'Teach', lastName: 'Er', employmentType: 'permanent', joiningDate: '2026-04-01', jobRoleId: teacherRole._id })).body.data.staff;
    await hr.post(`/staff/${staff._id}/link-user`, { userId: String(tu._id) });
    await admin.post('/subject-assignments', { academicSessionId: session._id, sectionId: section._id, subjectId: subject._id, teacherStaffId: staff._id });
    teacher = as(await login('teacher@alpha.in'));
    for (const n of ['Asha', 'Other']) kids[n] = (await admin.post('/students', { firstName: n, lastName: 'Kid', dateOfBirth: '2016-02-02', gender: 'female', enrollment: { academicSessionId: session._id, classId: cls._id, sectionId: section._id } })).body.data.student;
  });
  afterAll(async () => { vi.restoreAllMocks(); await mongoose.disconnect(); });

  it('portal accounts: a guardian sees a child only after the link is verified, and never another family\'s child', async () => {
    const g = await admin.post(`/students/${kids.Asha._id}/guardians`, { guardian: { firstName: 'Meera', lastName: 'Kid', phone: '9876500001', email: 'meera@example.com' }, relationship: 'mother' });
    const link = g.body.data.link; const guardianId = g.body.data.guardian._id;
    expect((await request(app).post(api('/portal-accounts')).set('authorization', (await login('teacher@alpha.in'))).send({ kind: 'guardian', targetId: guardianId, email: 'meera@example.com' })).status).toBe(403);
    expect((await office.post('/portal-accounts', { kind: 'guardian', targetId: guardianId, email: 'meera@example.com' })).status).toBe(201);
    expect((await office.post('/portal-accounts', { kind: 'guardian', targetId: guardianId, email: 'other@example.com' })).body.error.code).toBe('ALREADY_LINKED');
    parentUser = await activate('meera@example.com'); parentTok = await login('meera@example.com');
    const p = as(parentTok);
    expect((await p.get('/portal/parent/children')).body.data.children).toEqual([]); // not verified yet
    expect((await p.get(`/portal/parent/children/${kids.Asha._id}`)).status).toBe(404);
    expect((await admin.post(`/students/${kids.Asha._id}/guardians/${link._id}/verify`)).status).toBe(200);
    const list = (await p.get('/portal/parent/children')).body.data.children;
    expect(list.map((c) => c.name)).toEqual(['Asha Kid']);
    expect((await p.get(`/portal/parent/children/${kids.Asha._id}`)).status).toBe(200);
    expect((await p.get(`/portal/parent/children/${kids.Other._id}`)).status).toBe(404);
    expect((await p.get('/students')).status).toBe(403); expect((await p.get('/homework')).status).toBe(403);
    expect((await admin.patch(`/students/${kids.Asha._id}/guardians/${link._id}`, { canViewFees: false })).status).toBe(200);
    expect((await p.get(`/portal/parent/children/${kids.Asha._id}/fee-account`)).status).toBe(403);
  });

  it('homework: teacher publishes -> parent and student are notified once; student submits; teacher grades; parent sees feedback', async () => {
    const s = await office.post('/portal-accounts', { kind: 'student', targetId: kids.Asha._id, email: 'asha@example.com' });
    expect(s.status).toBe(201); studentUser = await activate('asha@example.com'); studentTok = await login('asha@example.com');
    const st = as(studentTok); const p = as(parentTok);
    const hw = (await teacher.post('/homework', { academicSessionId: session._id, sectionId: section._id, subjectId: subject._id, title: 'Chapter 4 exercises', description: 'Do 1-10', dueAt: new Date(Date.now() + 3 * 86400000).toISOString(), maxMarks: 10 })).body.data.homework;
    expect((await st.get('/portal/student/homework')).body.data.homework).toEqual([]); // drafts are invisible
    expect((await teacher.post(`/homework/${hw._id}/publish`)).status).toBe(200);
    expect((await teacher.post(`/homework/${hw._id}/publish`)).status).toBe(409);
    expect(await Notification.countDocuments({ userId: parentUser._id, templateKey: 'homework_published' })).toBe(1);
    expect(await Notification.countDocuments({ userId: studentUser._id, templateKey: 'homework_published' })).toBe(1);
    expect((await p.get(`/portal/parent/children/${kids.Asha._id}/homework`)).body.data.homework[0].submission.state).toBe('missing');
    expect((await st.post(`/portal/student/homework/${hw._id}/submissions`, { text: 'My answers' })).status).toBe(201);
    const rev = await st.post(`/portal/student/homework/${hw._id}/submissions`, { text: 'Better answers' });
    expect(rev.body.data.submission.revision).toBe(2);
    const subs = (await teacher.get(`/homework/${hw._id}/submissions`)).body.data;
    expect(subs.tally).toMatchObject({ submitted: 1, missing: 1 });
    const sub = subs.students.find((x) => x.state === 'submitted').submission;
    expect((await teacher.post(`/homework/${hw._id}/submissions/${sub._id}/feedback`, { feedback: 'Well done', marks: 11 })).status).toBe(400);
    expect((await teacher.post(`/homework/${hw._id}/submissions/${sub._id}/feedback`, { feedback: 'Well done', marks: 9 })).status).toBe(200);
    expect((await st.post(`/portal/student/homework/${hw._id}/submissions`, { text: 'Too late to change' })).body.error.code).toBe('ALREADY_GRADED');
    const seen = (await p.get(`/portal/parent/children/${kids.Asha._id}/homework`)).body.data.homework[0].submission;
    expect([seen.state, seen.feedback, seen.marks]).toEqual(['graded', 'Well done', 9]);
    expect((await teacher.patch(`/homework/${hw._id}`, { title: 'Renamed after publishing' })).body.error.code).toBe('HOMEWORK_PUBLISHED');
  });

  it('announcements: fan-out is idempotent; scheduled ones are published by the job; drafts and others\' notifications stay private', async () => {
    const a = (await office.post('/announcements', { title: 'Sports day', body: 'Sports day is on Friday. Wear the house colours.', audience: { groups: ['parents', 'students'], sectionIds: [section._id] } })).body.data.announcement;
    expect((await office.post(`/announcements/${a._id}/publish`)).status).toBe(403); // clerks draft, principals publish
    const pub = await principal.post(`/announcements/${a._id}/publish`);
    expect(pub.body.data.recipients).toBe(2);
    expect((await principal.post(`/announcements/${a._id}/publish`)).body.error.code).toBe('ALREADY_PUBLISHED');
    expect(await Notification.countDocuments({ userId: parentUser._id, dedupeKey: `announcement:${a._id}` })).toBe(1);
    const inbox = (await as(parentTok).get('/notifications?unread=true')).body.data;
    expect(inbox.unreadCount).toBeGreaterThanOrEqual(2);
    const mine = inbox.notifications[0];
    expect((await as(studentTok).post(`/notifications/${mine._id}/read`)).status).toBe(404); // someone else's
    expect((await as(parentTok).post(`/notifications/${mine._id}/read`)).status).toBe(200);
    const b = (await office.post('/announcements', { title: 'Parent meeting', body: 'Meeting on Monday at 10am.', audience: { groups: ['parents'] } })).body.data.announcement;
    expect((await principal.post(`/announcements/${b._id}/schedule`, { publishAt: new Date(Date.now() + 3600_000).toISOString() })).status).toBe(200);
    expect((await publishDueAnnouncements(new Date())).published).toBe(0);
    expect((await publishDueAnnouncements(new Date(Date.now() + 2 * 3600_000))).published).toBe(1);
    expect((await Announcement.findById(b._id)).status).toBe('published');
    expect(await Notification.countDocuments({ userId: parentUser._id, dedupeKey: `announcement:${b._id}` })).toBe(1);
    expect((await publishDueAnnouncements(new Date(Date.now() + 3 * 3600_000))).published).toBe(0); // nothing is published twice
  });

  it('email deliveries are retried with backoff and dead-lettered after the last attempt; business actions never wait for them', async () => {
    const rows = await NotificationDelivery.find({ userId: parentUser._id, channel: 'email' }).lean();
    expect(rows.length).toBeGreaterThan(0);
    const spy = vi.spyOn(providers, 'sendEmail').mockRejectedValue(new Error('smtp down'));
    let now = new Date(Date.now() + 10_000);
    const first = await processDeliveries({ now });
    expect(first.retried).toBeGreaterThan(0);
    for (let i = 0; i < 5; i += 1) { now = new Date(now.getTime() + 7 * 3600_000); await processDeliveries({ now }); }
    expect(await NotificationDelivery.countDocuments({ status: 'dead' })).toBeGreaterThan(0);
    spy.mockRestore();
    const sendOk = vi.spyOn(providers, 'sendEmail').mockResolvedValue();
    await NotificationDelivery.updateMany({ status: 'dead' }, { $set: { status: 'pending', nextAttemptAt: new Date(0), attempts: 0 } });
    expect((await processDeliveries({ now: new Date() })).sent).toBeGreaterThan(0); sendOk.mockRestore();
  });

  it('revoking portal access ends the parent\'s sessions at once', async () => {
    const guardianId = (await as(parentTok).get('/portal/parent/children')).status; expect(guardianId).toBe(200);
    const { Guardian } = await import('../../src/modules/guardians/model.js');
    const g = await Guardian.findOne({ userId: parentUser._id }).lean();
    expect((await office.post('/portal-accounts/revoke', { kind: 'guardian', targetId: String(g._id) })).status).toBe(200);
    expect((await as(parentTok).get('/portal/parent/children')).status).toBe(401);
    expect((await request(app).post(api('/auth/login')).send({ identifier: 'meera@example.com', password: PW, schoolCode: 'alpha' })).status).toBe(403);
  });
});
