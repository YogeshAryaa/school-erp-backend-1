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
import { localDateString } from '../../src/shared/utils/dates.js';

const URI = process.env.TEST_MONGODB_URI;
const PW = 'Correct-horse-9';
const api = (p) => `/api/v1${p}`;
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

describe.skipIf(!URI)('Phase F against MongoDB', () => {
  let a, principal, principal2, coord, teacherA, session, secA, secB, math, sci, staff = {}, students = [], periods = [];
  const as = (t) => ({
    get: (p) => request(app).get(api(p)).set('authorization', t), post: (p, b) => request(app).post(api(p)).set('authorization', t).send(b),
    put: (p, b) => request(app).put(api(p)).set('authorization', t).send(b), patch: (p, b) => request(app).patch(api(p)).set('authorization', t).send(b),
  });
  const login = async (email) => as(`Bearer ${(await request(app).post(api('/auth/login')).send({ identifier: email, password: PW, schoolCode: 'alpha' })).body.data.accessToken}`);

  beforeAll(async () => {
    await mongoose.connect(URI);
    await mongoose.connection.dropDatabase();
    await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
    const school = await School.create({ name: 'alpha', code: 'alpha', timezone: 'Asia/Kolkata' });
    const roles = {};
    for (const t of ROLE_TEMPLATES) roles[t.key] = await Role.create({ schoolId: school._id, key: t.key, name: t.name, defaultScope: t.defaultScope, permissions: t.permissions });
    const mk = async (email, key, scope) => {
      const u = await User.create({ schoolId: school._id, name: email, email, passwordHash: await hashPassword(PW) });
      await RoleAssignment.create({ schoolId: school._id, userId: u._id, roleId: roles[key]._id, scope: { type: scope ?? roles[key].defaultScope }, grantedBy: u._id });
      return u;
    };
    await mk('admin@alpha.in', 'SCHOOL_ADMIN'); await mk('principal@alpha.in', 'PRINCIPAL'); await mk('principal2@alpha.in', 'PRINCIPAL'); await mk('coord@alpha.in', 'ACADEMIC_COORDINATOR'); await mk('hr@alpha.in', 'HR_MANAGER');
    const tuA = await mk('ta@alpha.in', 'TEACHER'); const tuB = await mk('tb@alpha.in', 'TEACHER');
    a = await login('admin@alpha.in'); principal = await login('principal@alpha.in'); principal2 = await login('principal2@alpha.in'); coord = await login('coord@alpha.in'); const hr = await login('hr@alpha.in');
    await a.patch('/school/settings', { calendar: { weeklyOffDays: [] } });
    session = (await a.post('/academic-sessions', { name: 'AY test', startDate: day(-60), endDate: day(300) })).body.data.session;
    await a.post(`/academic-sessions/${session._id}/activate`);
    await a.post('/classes/bootstrap-defaults'); await hr.post('/job-roles/bootstrap-defaults');
    const cls = (await a.get('/classes?gradeLevel=5')).body.data.classes[0];
    secA = (await a.post('/sections', { academicSessionId: session._id, classId: cls._id, name: 'A' })).body.data.section;
    secB = (await a.post('/sections', { academicSessionId: session._id, classId: cls._id, name: 'B' })).body.data.section;
    math = (await a.post('/subjects', { code: 'MATH', name: 'Maths' })).body.data.subject; sci = (await a.post('/subjects', { code: 'SCI', name: 'Science' })).body.data.subject;
    const teacherRole = (await hr.get('/job-roles?q=TEACHER')).body.data.jobRoles.find((r) => r.code === 'TEACHER');
    for (const [k, u] of [['A', tuA], ['B', tuB]]) {
      staff[k] = (await hr.post('/staff', { firstName: `T${k}`, lastName: 'X', employmentType: 'permanent', joiningDate: '2026-04-01', jobRoleId: teacherRole._id })).body.data.staff;
      await hr.post(`/staff/${staff[k]._id}/link-user`, { userId: String(u._id) });
    }
    for (const [sec, subj, st] of [[secA, math, 'A'], [secA, sci, 'B'], [secB, math, 'A']]) await a.post('/subject-assignments', { academicSessionId: session._id, sectionId: sec._id, subjectId: subj._id, teacherStaffId: staff[st]._id });
    teacherA = await login('ta@alpha.in');
    for (const n of ['Asha', 'Bhanu', 'Chitra']) students.push((await a.post('/students', { firstName: n, lastName: 'P', dateOfBirth: '2016-02-02', gender: 'female', enrollment: { academicSessionId: session._id, classId: cls._id, sectionId: secA._id } })).body.data.student);
    periods = [(await a.post('/periods', { name: 'P1', order: 1, startTime: '09:00', endTime: '09:45' })).body.data.period, (await a.post('/periods', { name: 'P2', order: 2, startTime: '09:45', endTime: '10:30' })).body.data.period];
  });
  afterAll(async () => { await mongoose.disconnect(); });

  it('timetable: conflicts across sections block publication; published is immutable; new version supersedes', async () => {
    const entry = (sec, subj, st, p, day = 1) => ({ dayOfWeek: day, periodId: p._id, subjectId: subj._id, teacherStaffId: staff[st]._id });
    const tA = (await a.post('/timetable', { academicSessionId: session._id, sectionId: secA._id, effectiveFrom: day(-30) })).body.data.timetable;
    expect((await a.put(`/timetable/${tA._id}/entries`, { entries: [entry(secA, math, 'A', periods[0]), entry(secA, sci, 'B', periods[1])] })).status).toBe(200);
    expect((await a.post('/timetable/validate', { timetableId: tA._id })).body.data.valid).toBe(true);
    expect((await a.post(`/timetable/${tA._id}/publish`, {})).status).toBe(200);
    expect((await a.put(`/timetable/${tA._id}/entries`, { entries: [] })).body.error.code).toBe('TIMETABLE_PUBLISHED');
    const tB = (await a.post('/timetable', { academicSessionId: session._id, sectionId: secB._id, effectiveFrom: day(-30) })).body.data.timetable;
    await a.put(`/timetable/${tB._id}/entries`, { entries: [entry(secB, math, 'A', periods[0])] }); // teacher A already teaches P1 Monday in section A
    const bad = await a.post(`/timetable/${tB._id}/publish`, {});
    expect([bad.status, bad.body.error.code]).toEqual([409, 'TIMETABLE_INVALID']);
    expect(bad.body.error.details.some((d) => d.type === 'TEACHER')).toBe(true);
    await a.put(`/timetable/${tB._id}/entries`, { entries: [entry(secB, math, 'A', periods[1])] });
    expect((await a.post(`/timetable/${tB._id}/publish`, {})).status).toBe(200);
    const v2 = (await a.post(`/timetable/${tA._id}/new-version`)).body.data.timetable;
    expect((await a.post(`/timetable/${v2._id}/publish`, { effectiveFrom: day(5) })).status).toBe(200);
    const history = (await a.get(`/timetable?sectionId=${secA._id}`)).body.data.timetables;
    expect(history).toHaveLength(2);
    expect(history.find((t) => t._id === tA._id).effectiveTo.slice(0, 10)).toBe(day(4));
    expect((await teacherA.get('/timetable/mine')).status).toBe(200);
  });

  it('attendance: open is idempotent; marking, one-time submit, locked corrections with history, reports', async () => {
    const open = await teacherA.post('/attendance/sessions', { sectionId: secA._id });
    const again = await teacherA.post('/attendance/sessions', { sectionId: secA._id });
    expect([open.body.data.created, again.body.data.created, again.body.data.session._id]).toEqual([true, false, open.body.data.session._id]);
    const sid = open.body.data.session._id;
    expect((await teacherA.post('/attendance/sessions', { sectionId: secA._id, date: day(1) })).body.error.code).toBe('FUTURE_DATE');
    expect((await a.post('/attendance/sessions', { sectionId: secA._id, date: day(-20) })).body.error.code).toBe('DATE_OUT_OF_WINDOW');
    expect((await teacherA.post(`/attendance/sessions/${sid}/submit`)).body.error.code).toBe('UNMARKED_STUDENTS');
    const marks = [{ studentId: students[0]._id, status: 'present' }, { studentId: students[1]._id, status: 'late', arrivalTime: '09:20' }, { studentId: students[2]._id, status: 'absent' }];
    expect((await teacherA.put(`/attendance/sessions/${sid}/records`, { records: marks })).status).toBe(200);
    expect((await teacherA.post(`/attendance/sessions/${sid}/submit`)).status).toBe(200);
    expect((await teacherA.post(`/attendance/sessions/${sid}/submit`)).body.error.code).toBe('ALREADY_SUBMITTED');
    expect((await teacherA.put(`/attendance/sessions/${sid}/records`, { records: marks })).body.error.code).toBe('SESSION_NOT_EDITABLE');
    const detail = (await a.get(`/attendance/sessions/${sid}`)).body.data;
    expect(detail.session.summary).toMatchObject({ present: 1, late: 1, absent: 1 });
    const rec = detail.roster.find((r) => r.studentId === students[2]._id).record;
    expect((await teacherA.post(`/attendance/records/${rec._id}/corrections`, { status: 'present', reason: 'Was present' })).status).toBe(403); // teachers cannot correct
    expect((await coord.post(`/attendance/records/${rec._id}/corrections`, { status: 'present', reason: 'Was present, marked wrongly' })).status).toBe(201);
    const hist = (await coord.get(`/attendance/records/${rec._id}/corrections`)).body.data.corrections;
    expect(hist[0]).toMatchObject({ before: { status: 'absent' }, after: { status: 'present' } });
    await coord.post(`/attendance/sessions/${sid}/lock`);
    expect((await a.get(`/attendance/reports?studentId=${students[2]._id}&from=${day(-1)}&to=${day(1)}`)).body.data.summary).toMatchObject({ present: 1, percentage: 100 });
    const sec = (await a.get(`/attendance/reports?sectionId=${secA._id}&from=${day(-1)}&to=${day(1)}`)).body.data;
    expect(sec.sessions).toBe(1); expect(sec.students).toHaveLength(3);
    expect(localDateString(new Date(), 'Asia/Kolkata')).toBe(detail.session.date.slice(0, 10));
  });

  it('exams: schedule -> marks (assigned teacher only) -> submit -> review -> publish -> corrections with two-person approval', async () => {
    const cls = secA.classId;
    const scheme = (await a.post('/grading-schemes', { name: 'Std', passPercentage: 33, isDefault: true, bands: [{ grade: 'A', minPercent: 81, maxPercent: 100 }, { grade: 'B', minPercent: 61, maxPercent: 80 }, { grade: 'C', minPercent: 33, maxPercent: 60 }, { grade: 'D', minPercent: 0, maxPercent: 32 }] })).body.data.scheme;
    const exam = (await a.post('/exams', { academicSessionId: session._id, name: 'Unit 1', type: 'unit_test', classIds: [cls], gradingSchemeId: scheme._id, startDate: day(1), endDate: day(10) })).body.data.exam;
    const sched = await a.put(`/exams/${exam._id}/schedule`, { entries: [{ sectionId: secA._id, subjectId: math._id, maxMarks: 50, passMarks: 17.5, examDate: day(2) }, { sectionId: secA._id, subjectId: sci._id, maxMarks: 50, passMarks: 17.5, examDate: day(3) }] });
    expect(sched.body.data.papers).toBe(2);
    const papers = (await a.get(`/exam-subjects?examId=${exam._id}`)).body.data.papers; const mathP = papers.find((p) => p.subjectId === math._id); const sciP = papers.find((p) => p.subjectId === sci._id);
    const entries = [{ studentId: students[0]._id, status: 'present', marks: 45.5 }, { studentId: students[1]._id, status: 'present', marks: 20 }, { studentId: students[2]._id, status: 'absent' }];
    expect((await teacherA.put(`/exam-subjects/${mathP._id}/marks`, { entries: [{ ...entries[0], marks: 51 }, entries[1], entries[2]] })).status).toBe(400);
    expect((await teacherA.put(`/exam-subjects/${mathP._id}/marks`, { entries })).status).toBe(200);
    const tb = await login('tb@alpha.in'); // teaches math in section B only
    expect((await tb.put(`/exam-subjects/${mathP._id}/marks`, { entries })).status).toBe(403); // in scope (assigned_classes covers the whole class) but not the assigned subject teacher: refused with 403, nothing written
    expect((await teacherA.post(`/exam-subjects/${mathP._id}/submit-marks`)).status).toBe(200);
    expect((await teacherA.put(`/exam-subjects/${mathP._id}/marks`, { entries })).body.error.code).toBe('MARKS_LOCKED');
    expect((await a.post(`/exams/${exam._id}/publish-results`)).body.error.code).toBe('PAPERS_NOT_APPROVED');
    expect((await teacherA.post(`/exam-subjects/${mathP._id}/review`, { decision: 'approve' })).status).toBe(403);
    expect((await coord.post(`/exam-subjects/${mathP._id}/review`, { decision: 'return', note: 'Recheck absentees' })).status).toBe(200);
    expect((await teacherA.post(`/exam-subjects/${mathP._id}/submit-marks`)).status).toBe(200);
    expect((await coord.post(`/exam-subjects/${mathP._id}/review`, { decision: 'approve' })).status).toBe(200);
    // science is taught by teacher B in this fixture (staff B); admin enters for the sake of the flow
    await a.put(`/exam-subjects/${sciP._id}/marks`, { entries: [{ studentId: students[0]._id, status: 'present', marks: 40 }, { studentId: students[1]._id, status: 'present', marks: 10 }, { studentId: students[2]._id, status: 'exempt' }] });
    await a.post(`/exam-subjects/${sciP._id}/submit-marks`);
    expect((await coord.post(`/exam-subjects/${sciP._id}/review`, { decision: 'approve' })).status).toBe(200);
    await principal.put(`/exams/${exam._id}/remarks`, { studentId: students[0]._id, principalRemark: 'Excellent' });
    const pub = await principal.post(`/exams/${exam._id}/publish-results`);
    expect(pub.body.data.published).toBe(3);
    expect((await principal.post(`/exams/${exam._id}/publish-results`)).body.error.code).toBe('ALREADY_PUBLISHED');
    expect((await teacherA.put(`/exam-subjects/${mathP._id}/marks`, { entries })).body.error.code).toBe('EXAM_NOT_OPEN');
    const results = (await principal.get(`/exam-results?examId=${exam._id}`)).body.data.results;
    const r0 = results.find((r) => r.studentId === students[0]._id); const r1 = results.find((r) => r.studentId === students[1]._id); const r2 = results.find((r) => r.studentId === students[2]._id);
    expect([r0.percentage, r0.grade, r0.resultStatus, r0.principalRemark]).toEqual([85.5, 'A', 'pass', 'Excellent']);
    expect([r1.percentage, r1.resultStatus]).toEqual([30, 'fail']);
    expect([r2.resultStatus, r2.totalMax]).toEqual(['fail', 50]); // absent in maths, exempt in science
    const corr = await principal.post(`/exam-results/${r1._id}/corrections`, { subjectId: math._id, status: 'present', marks: 30, reason: 'Re-evaluation found missed answer' });
    expect(corr.body.data.applied).toBe(false);
    expect((await principal.post(`/exam-results/${r1._id}/corrections/${corr.body.data.correction._id}/approve`, {})).body.error.code).toBe('SEPARATION_OF_DUTIES');
    const approved = await principal2.post(`/exam-results/${r1._id}/corrections/${corr.body.data.correction._id}/approve`, {});
    expect(approved.status).toBe(200);
    expect([approved.body.data.result.version, approved.body.data.result.percentage, approved.body.data.result.resultStatus]).toEqual([2, 40, 'fail']); // 40% overall, but science (10/50) is still below its pass mark of 17.5
    const history = (await principal.get(`/exam-results/${r1._id}/history`)).body.data;
    expect(history.currentVersion).toBe(2); expect(history.versions).toHaveLength(1); expect(history.versions[0].snapshot.percentage).toBe(30);
    expect(history.corrections.map((c) => c.status)).toEqual(['applied']);
    expect((await principal.get(`/report-cards?examId=${exam._id}&studentId=${students[0]._id}`)).body.data.result.grade).toBe('A');
  });
});
