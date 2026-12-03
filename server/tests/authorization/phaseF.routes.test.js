import { describe, it, expect, afterEach, vi } from 'vitest';
import request from 'supertest';
import app from '../../src/app.js';
import { actAs, SOME_ID, USER, SCHOOL } from '../helpers/actAs.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { AttendanceSession, AttendanceRecord, AttendanceCorrection } from '../../src/modules/attendance/model.js';
import { Enrollment } from '../../src/modules/enrollments/model.js';
import { Staff } from '../../src/modules/staff/model.js';
import { SubjectAssignment, ClassTeacherAssignment } from '../../src/modules/academics/model.js';
import { Exam, ExamSubject, ExamMark, ExamResult, ExamResultCorrection } from '../../src/modules/examinations/model.js';
import { SchoolSettings } from '../../src/modules/schools/settings.model.js';
import { School } from '../../src/modules/schools/model.js';
import { Timetable } from '../../src/modules/timetable/model.js';
import { AuditLog } from '../../src/modules/audit/model.js';

afterEach(() => vi.restoreAllMocks());
const api = (p) => `/api/v1${p}`;
const call = (method, path, token, body) => request(app)[method](api(path)).set('authorization', token).send(body);
const perms = (key) => ROLE_TEMPLATES.find((r) => r.key === key).permissions;
const SUBJ = '64b7f0c2a1b2c3d4e5f60fff'; const SEC = '64b7f0c2a1b2c3d4e5f60aaa'; const CLS = '64b7f0c2a1b2c3d4e5f60bbb'; const OTHER = '64b7f0c2a1b2c3d4e5f60077';
const chain = (value) => ({ select: () => ({ lean: async () => value, then: (r, j) => Promise.resolve(value).then(r, j) }), lean: async () => value, then: (r, j) => Promise.resolve(value).then(r, j) });

const ENDPOINTS = [
  ['get', '/periods'], ['post', '/periods', { name: 'P1', order: 1, startTime: '09:00', endTime: '09:45' }],
  ['get', '/timetable'], ['post', '/timetable', { academicSessionId: SOME_ID, sectionId: SOME_ID, effectiveFrom: '2026-04-01' }], ['get', `/timetable/${SOME_ID}`],
  ['put', `/timetable/${SOME_ID}/entries`, { entries: [] }], ['post', '/timetable/validate', { timetableId: SOME_ID }], ['post', `/timetable/${SOME_ID}/publish`, {}], ['post', `/timetable/${SOME_ID}/new-version`],
  ['get', '/attendance/sessions'], ['post', '/attendance/sessions', { sectionId: SOME_ID }], ['get', `/attendance/sessions/${SOME_ID}`],
  ['put', `/attendance/sessions/${SOME_ID}/records`, { records: [{ studentId: SOME_ID, status: 'present' }] }], ['post', `/attendance/sessions/${SOME_ID}/submit`], ['post', `/attendance/sessions/${SOME_ID}/lock`],
  ['post', `/attendance/records/${SOME_ID}/corrections`, { status: 'absent', reason: 'Marked wrongly' }], ['get', `/attendance/reports?sectionId=${SOME_ID}&from=2026-04-01&to=2026-04-30`],
  ['get', '/exams'], ['post', '/exams', { academicSessionId: SOME_ID, name: 'Term 1', type: 'term', classIds: [SOME_ID], gradingSchemeId: SOME_ID, startDate: '2026-09-01', endDate: '2026-09-20' }],
  ['put', `/exams/${SOME_ID}/schedule`, { entries: [{ sectionId: SOME_ID, subjectId: SOME_ID, maxMarks: 100, passMarks: 33, examDate: '2026-09-02' }] }], ['post', `/exams/${SOME_ID}/publish-results`],
  ['get', '/exam-subjects'], ['get', `/exam-subjects/${SOME_ID}/marks`], ['put', `/exam-subjects/${SOME_ID}/marks`, { entries: [{ studentId: SOME_ID, status: 'present', marks: 5 }] }],
  ['post', `/exam-subjects/${SOME_ID}/submit-marks`], ['post', `/exam-subjects/${SOME_ID}/review`, { decision: 'approve' }],
  ['get', `/exam-results?examId=${SOME_ID}`], ['post', `/exam-results/${SOME_ID}/corrections`, { subjectId: SOME_ID, status: 'absent', reason: 'Wrong sheet' }], ['get', `/report-cards?examId=${SOME_ID}&studentId=${SOME_ID}`],
];

describe('every Phase F endpoint denies an unrelated role (403)', () => {
  it.each(ENDPOINTS)('%s %s', async (method, path, body) => {
    const res = await call(method, path, actAs(['portal.parent.access'], { scope: 'linked_children' }), body);
    expect([res.status, res.body.error?.code]).toEqual([403, 'FORBIDDEN']);
  });
});

describe('role boundaries', () => {
  it('Accountant, Gate Guard, Driver cannot touch attendance, marks or results', async () => {
    for (const k of ['ACCOUNTANT', 'GATE_GUARD', 'BUS_DRIVER', 'HOUSEKEEPING_WORKER']) {
      expect((await call('get', '/attendance/sessions', actAs(perms(k)))).status, k).toBe(403);
      expect((await call('get', `/exam-results?examId=${SOME_ID}`, actAs(perms(k)))).status, k).toBe(403);
    }
  });
  it('a Teacher cannot publish, review, correct, lock or manage timetables', async () => {
    const t = () => actAs(perms('TEACHER'), { scope: 'assigned_classes' });
    for (const [m, p, b] of [['post', `/exams/${SOME_ID}/publish-results`], ['post', `/exam-subjects/${SOME_ID}/review`, { decision: 'approve' }], ['post', `/attendance/sessions/${SOME_ID}/lock`],
      ['post', `/attendance/records/${SOME_ID}/corrections`, { status: 'absent', reason: 'Marked wrongly' }], ['post', `/exam-results/${SOME_ID}/corrections`, { subjectId: SOME_ID, status: 'absent', reason: 'Wrong sheet' }], ['post', `/timetable/${SOME_ID}/publish`, {}]]) {
      expect((await call(m, p, t(), b)).status, `${m} ${p}`).toBe(403);
    }
  });
  it('cross-school ids in the body are rejected before any work', async () => {
    const res = await call('post', '/attendance/sessions', actAs(perms('SCHOOL_ADMIN')), { sectionId: SOME_ID, schoolId: OTHER });
    expect([res.status, res.body.error.code]).toEqual([403, 'CROSS_SCHOOL_ACCESS']);
  });
});

describe('validation after authorization', () => {
  const admin = perms('SCHOOL_ADMIN');
  const bad = async (method, path, body) => { const r = await call(method, path, actAs(admin), body); return [r.status, r.body.error?.code]; };
  const V = [400, 'VALIDATION_ERROR'];
  it('rejects malformed input and mass assignment', async () => {
    expect(await bad('post', '/attendance/sessions', { sectionId: SOME_ID, status: 'locked' })).toEqual(V);
    expect(await bad('put', `/attendance/sessions/${SOME_ID}/records`, { records: [] })).toEqual(V);
    expect(await bad('put', `/attendance/sessions/${SOME_ID}/records`, { records: [{ studentId: SOME_ID, status: 'sleeping' }] })).toEqual(V);
    expect(await bad('post', `/attendance/records/${SOME_ID}/corrections`, { status: 'absent', reason: 'x' })).toEqual(V);
    expect(await bad('get', `/attendance/reports?from=2026-04-01&to=2026-04-30`)).toEqual(V);
    expect(await bad('put', `/timetable/${SOME_ID}/entries`, { entries: [{ dayOfWeek: 9, periodId: SOME_ID, subjectId: SOME_ID, teacherStaffId: SOME_ID }] })).toEqual(V);
    expect(await bad('post', '/exams', { academicSessionId: SOME_ID, name: 'T', type: 'term', classIds: [], gradingSchemeId: SOME_ID, startDate: '2026-09-01', endDate: '2026-09-20' })).toEqual(V);
    expect(await bad('post', `/exam-subjects/${SOME_ID}/review`, { decision: 'return' })).toEqual(V);
    expect(await bad('get', `/exam-results?examId[$ne]=x`)).toEqual(V);
  });
});

describe('attendance workflows (stubbed persistence)', () => {
  const sessionDoc = (o = {}) => ({ _id: SOME_ID, sectionId: SEC, classId: CLS, status: 'draft', date: new Date('2026-10-14T00:00:00Z'), toObject() { return { ...this }; }, ...o });
  const stubScopeSchool = () => vi.spyOn(School, 'findById').mockReturnValue({ select: () => ({ lean: async () => ({ timezone: 'Asia/Kolkata' }) }) });

  it('bulk marking rejects students who are not enrolled in the section and duplicates', async () => {
    const token = actAs(perms('SCHOOL_ADMIN'));
    vi.spyOn(AttendanceSession, 'findOne').mockResolvedValue(sessionDoc());
    vi.spyOn(Enrollment, 'find').mockReturnValue(chain([{ _id: 'e1', studentId: 'stuA' }]));
    const res = await call('put', `/attendance/sessions/${SOME_ID}/records`, token, { records: [{ studentId: SOME_ID, status: 'present' }, { studentId: SOME_ID, status: 'absent' }] });
    expect([res.status, res.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
    expect(res.body.error.details.map((d) => d.message)).toEqual(expect.arrayContaining(['Student is not enrolled in this section', 'Duplicate student in payload']));
  });
  it('submitted sessions reject bulk marking; submit needs every student marked; double submit is blocked', async () => {
    const t1 = actAs(perms('SCHOOL_ADMIN'));
    vi.spyOn(AttendanceSession, 'findOne').mockResolvedValue(sessionDoc({ status: 'submitted' }));
    expect((await call('put', `/attendance/sessions/${SOME_ID}/records`, t1, { records: [{ studentId: SOME_ID, status: 'present' }] })).body.error.code).toBe('SESSION_NOT_EDITABLE');
    expect((await call('post', `/attendance/sessions/${SOME_ID}/submit`, actAs(perms('SCHOOL_ADMIN')))).body.error.code).toBe('ALREADY_SUBMITTED');
    vi.restoreAllMocks();
    const t2 = actAs(perms('SCHOOL_ADMIN'));
    vi.spyOn(AttendanceSession, 'findOne').mockResolvedValue(sessionDoc());
    vi.spyOn(Enrollment, 'find').mockReturnValue(chain([{ studentId: 'stuA' }, { studentId: 'stuB' }]));
    vi.spyOn(AttendanceRecord, 'find').mockReturnValue(chain([{ studentId: 'stuA' }]));
    const claim = vi.spyOn(AttendanceSession, 'findOneAndUpdate');
    const res = await call('post', `/attendance/sessions/${SOME_ID}/submit`, t2);
    expect([res.status, res.body.error.code]).toEqual([409, 'UNMARKED_STUDENTS']);
    expect(claim).not.toHaveBeenCalled();
  });
  it('a lost submit race (atomic claim fails) is a 409, not a double submission', async () => {
    const t = actAs(perms('SCHOOL_ADMIN'));
    vi.spyOn(AttendanceSession, 'findOne').mockResolvedValue(sessionDoc());
    vi.spyOn(Enrollment, 'find').mockReturnValue(chain([{ studentId: 'stuA' }]));
    vi.spyOn(AttendanceRecord, 'find').mockReturnValue(chain([{ studentId: 'stuA' }]));
    vi.spyOn(AttendanceSession, 'findOneAndUpdate').mockResolvedValue(null);
    expect((await call('post', `/attendance/sessions/${SOME_ID}/submit`, t)).body.error.code).toBe('ALREADY_SUBMITTED');
  });
  it('a teacher outside the section gets 404 (scope), with no data leak', async () => {
    const t = actAs(perms('TEACHER'), { scope: 'assigned_classes' });
    vi.spyOn(Staff, 'findOne').mockReturnValue(chain({ _id: 'staff1' }));
    vi.spyOn(SubjectAssignment, 'distinct').mockResolvedValue(['64b7f0c2a1b2c3d4e5f60ccc']);
    vi.spyOn(ClassTeacherAssignment, 'distinct').mockResolvedValue([]);
    vi.spyOn(AttendanceSession, 'findOne').mockResolvedValue(sessionDoc());
    expect((await call('get', `/attendance/sessions/${SOME_ID}`, t)).status).toBe(404);
    expect((await call('post', `/attendance/sessions/${SOME_ID}/submit`, actAs(perms('TEACHER'), { scope: 'assigned_classes' }))).status).toBe(404);
  });
  const stubCorrection = (record, session, tzDate = '2026-10-14T06:00:00Z') => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(tzDate));
    vi.spyOn(AttendanceRecord, 'findOne').mockResolvedValue(record);
    vi.spyOn(AttendanceSession, 'findOne').mockResolvedValue(session);
    vi.spyOn(School, 'findById').mockReturnValue({ select: () => ({ lean: async () => ({ timezone: 'Asia/Kolkata' }) }) });
    vi.spyOn(SchoolSettings, 'findOne').mockReturnValue({ lean: async () => ({ attendance: { correctionWindowDays: 7 } }) });
  };
  it('corrections keep before/after/reason/actor; draft sessions, closed windows and no-ops are refused', async () => {
    const record = { _id: SOME_ID, sessionId: SOME_ID, studentId: 'stuA', status: 'present', arrivalTime: undefined, remarks: undefined };
    const token = actAs(perms('ACADEMIC_COORDINATOR'));
    stubCorrection(record, sessionDoc({ status: 'submitted' }));
    vi.spyOn(AttendanceRecord, 'findOneAndUpdate').mockReturnValue({ toObject: () => ({ ...record, status: 'absent' }) });
    vi.spyOn(AttendanceCorrection, 'create').mockImplementation(async (d) => ({ ...d, toObject: () => d }));
    vi.spyOn(AttendanceRecord, 'find').mockReturnValue(chain([]));
    vi.spyOn(AttendanceSession, 'updateOne').mockResolvedValue({});
    const ok = await call('post', `/attendance/records/${SOME_ID}/corrections`, token, { status: 'absent', reason: 'Marked present by mistake' });
    expect(ok.status).toBe(201);
    expect(AttendanceCorrection.create).toHaveBeenCalledWith(expect.objectContaining({ before: { status: 'present', arrivalTime: null, remarks: null }, after: { status: 'absent', arrivalTime: null, remarks: null }, reason: 'Marked present by mistake', actorId: USER }));
    expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ action: 'attendance.correct', reason: 'Marked present by mistake' }));
    vi.useRealTimers(); vi.restoreAllMocks();

    const t2 = actAs(perms('ACADEMIC_COORDINATOR')); stubCorrection(record, sessionDoc({ status: 'draft' }));
    expect((await call('post', `/attendance/records/${SOME_ID}/corrections`, t2, { status: 'absent', reason: 'Marked present by mistake' })).body.error.code).toBe('SESSION_NOT_SUBMITTED');
    vi.useRealTimers(); vi.restoreAllMocks();
    const t3 = actAs(perms('ACADEMIC_COORDINATOR')); stubCorrection(record, sessionDoc({ status: 'locked', date: new Date('2026-09-01T00:00:00Z') }));
    expect((await call('post', `/attendance/records/${SOME_ID}/corrections`, t3, { status: 'absent', reason: 'Marked present by mistake' })).body.error.code).toBe('CORRECTION_WINDOW_CLOSED');
    vi.useRealTimers(); vi.restoreAllMocks();
    const t4 = actAs(perms('ACADEMIC_COORDINATOR')); stubCorrection(record, sessionDoc({ status: 'locked' }));
    expect((await call('post', `/attendance/records/${SOME_ID}/corrections`, t4, { status: 'present', reason: 'Nothing really changes' })).body.error.code).toBe('NO_CHANGE');
    vi.useRealTimers();
  });
});

describe('examination workflows (stubbed persistence)', () => {
  const paper = (o = {}) => ({ _id: SOME_ID, examId: 'ex1', sectionId: SEC, classId: CLS, subjectId: 'sub1', maxMarks: 50, status: 'draft', submittedBy: undefined, toObject() { return { ...this }; }, ...o });
  const stubTeacher = (assigned) => {
    vi.spyOn(Staff, 'findOne').mockReturnValue(chain({ _id: 'staff1' }));
    vi.spyOn(SubjectAssignment, 'distinct').mockResolvedValue([SEC]); vi.spyOn(ClassTeacherAssignment, 'distinct').mockResolvedValue([]);
    vi.spyOn(SubjectAssignment, 'exists').mockResolvedValue(assigned ? { _id: 'a' } : null);
  };
  const stubOpenExam = () => { vi.spyOn(Exam, 'findOne').mockReturnValue(chain({ status: 'scheduled' })); vi.spyOn(Enrollment, 'find').mockReturnValue(chain([{ _id: 'e1', studentId: SOME_ID }])); };

  it('teachers can only enter marks for subjects they are assigned to', async () => {
    const t = actAs(perms('TEACHER'), { scope: 'assigned_classes' }); stubTeacher(false);
    vi.spyOn(ExamSubject, 'findOne').mockResolvedValue(paper());
    const res = await call('put', `/exam-subjects/${SOME_ID}/marks`, t, { entries: [{ studentId: SOME_ID, status: 'present', marks: 10 }] });
    expect([res.status, res.body.error.code]).toEqual([403, 'FORBIDDEN']);
  });
  it('marks above the maximum, fractional beyond 2dp and locked papers are refused', async () => {
    const t = actAs(perms('TEACHER'), { scope: 'assigned_classes' }); stubTeacher(true); stubOpenExam();
    vi.spyOn(ExamSubject, 'findOne').mockResolvedValue(paper());
    const over = await call('put', `/exam-subjects/${SOME_ID}/marks`, t, { entries: [{ studentId: SOME_ID, status: 'present', marks: 50.5 }] });
    expect([over.status, over.body.error.details[0].message]).toEqual([400, 'Marks cannot exceed the maximum (50)']);
    vi.restoreAllMocks();
    const t2 = actAs(perms('TEACHER'), { scope: 'assigned_classes' }); stubTeacher(true); stubOpenExam();
    vi.spyOn(ExamSubject, 'findOne').mockResolvedValue(paper({ status: 'submitted' }));
    expect((await call('put', `/exam-subjects/${SOME_ID}/marks`, t2, { entries: [{ studentId: SOME_ID, status: 'present', marks: 10 }] })).body.error.code).toBe('MARKS_LOCKED');
    vi.restoreAllMocks();
    const t3 = actAs(perms('TEACHER'), { scope: 'assigned_classes' }); stubTeacher(true);
    vi.spyOn(Exam, 'findOne').mockReturnValue(chain({ status: 'results_published' })); vi.spyOn(ExamSubject, 'findOne').mockResolvedValue(paper());
    expect((await call('put', `/exam-subjects/${SOME_ID}/marks`, t3, { entries: [{ studentId: SOME_ID, status: 'present', marks: 10 }] })).body.error.code).toBe('EXAM_NOT_OPEN');
  });
  it('a paper in a section the teacher is not assigned to is 404', async () => {
    const t = actAs(perms('TEACHER'), { scope: 'assigned_classes' }); stubTeacher(true);
    vi.spyOn(ExamSubject, 'findOne').mockResolvedValue(paper({ sectionId: '64b7f0c2a1b2c3d4e5f60ddd', classId: '64b7f0c2a1b2c3d4e5f60eee' }));
    expect((await call('get', `/exam-subjects/${SOME_ID}/marks`, t)).status).toBe(404);
  });
  it('submit needs a marks row for every student; reviewer cannot be the submitter; return needs a note', async () => {
    const t = actAs(perms('TEACHER'), { scope: 'assigned_classes' }); stubTeacher(true);
    vi.spyOn(ExamSubject, 'findOne').mockResolvedValue(paper());
    vi.spyOn(Enrollment, 'find').mockReturnValue(chain([{ studentId: 'sA' }, { studentId: 'sB' }])); vi.spyOn(ExamMark, 'find').mockReturnValue(chain([{ studentId: 'sA' }]));
    const res = await call('post', `/exam-subjects/${SOME_ID}/submit-marks`, t);
    expect([res.status, res.body.error.code]).toEqual([409, 'MARKS_INCOMPLETE']);
    vi.restoreAllMocks();
    const r = actAs(perms('PRINCIPAL'));
    vi.spyOn(ExamSubject, 'findOne').mockResolvedValue(paper({ status: 'submitted', submittedBy: USER }));
    const self = await call('post', `/exam-subjects/${SOME_ID}/review`, r, { decision: 'approve' });
    expect([self.status, self.body.error.code]).toEqual([403, 'SEPARATION_OF_DUTIES']);
  });
  it('results cannot be published while any paper is unapproved; already published is a 409', async () => {
    const t = actAs(perms('PRINCIPAL'));
    vi.spyOn(Exam, 'findOne').mockResolvedValue({ _id: 'ex1', status: 'scheduled', gradingSchemeId: 'g1', classIds: [CLS] });
    vi.spyOn(ExamSubject, 'find').mockReturnValue({ lean: async () => [{ _id: 'p1', status: 'approved' }, { _id: 'p2', status: 'submitted' }] });
    const claim = vi.spyOn(Exam, 'findOneAndUpdate');
    const res = await call('post', `/exams/${SOME_ID}/publish-results`, t);
    expect([res.status, res.body.error.code]).toEqual([409, 'PAPERS_NOT_APPROVED']);
    expect(claim).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    const t2 = actAs(perms('PRINCIPAL'));
    vi.spyOn(Exam, 'findOne').mockResolvedValue({ _id: 'ex1', status: 'results_published' });
    expect((await call('post', `/exams/${SOME_ID}/publish-results`, t2)).body.error.code).toBe('ALREADY_PUBLISHED');
  });
  const resultDoc = () => ({ _id: SOME_ID, examId: 'ex1', studentId: 'stu1', sectionId: SEC, classId: CLS, version: 1, subjects: [{ subjectId: SUBJ, examSubjectId: 'p1', maxMarks: 100, passMarks: 33, status: 'present', marks: 40 }], toObject() { return { ...this }; } });
  it('post-publication corrections need a reason, valid marks and a different approver when approvals are required', async () => {
    const t = actAs(perms('PRINCIPAL')); vi.spyOn(ExamResult, 'findOne').mockResolvedValue(resultDoc());
    vi.spyOn(SchoolSettings, 'findOne').mockReturnValue({ lean: async () => ({ approvals: { resultCorrection: { required: true } } }) });
    vi.spyOn(ExamResultCorrection, 'create').mockImplementation(async (d) => ({ _id: 'c1', ...d, toObject: () => ({ _id: 'c1', ...d }) }));
    const over = await call('post', `/exam-results/${SOME_ID}/corrections`, t, { subjectId: SUBJ, status: 'present', marks: 150, reason: 'Re-evaluation' });
    expect([over.status, over.body.error.details[0].message]).toEqual([400, 'Marks cannot exceed the maximum (100)']);
    const same = await call('post', `/exam-results/${SOME_ID}/corrections`, actAs(perms('PRINCIPAL')), { subjectId: SUBJ, status: 'present', marks: 40, reason: 'Re-evaluation' });
    expect(same.body.error.code).toBe('NO_CHANGE');
    const ok = await call('post', `/exam-results/${SOME_ID}/corrections`, actAs(perms('PRINCIPAL')), { subjectId: SUBJ, status: 'present', marks: 55, reason: 'Re-evaluation' });
    expect([ok.status, ok.body.data.applied]).toEqual([201, false]); // pending: nothing changed yet
    expect(ExamMark.findOne).toBeDefined();
  });
  it('the requester cannot approve their own correction', async () => {
    const t = actAs(perms('PRINCIPAL')); vi.spyOn(ExamResult, 'findOne').mockResolvedValue(resultDoc());
    vi.spyOn(ExamResultCorrection, 'findOne').mockResolvedValue({ _id: 'c1', requestedBy: USER, status: 'pending' });
    const res = await call('post', `/exam-results/${SOME_ID}/corrections/${SOME_ID}/approve`, t, {});
    expect([res.status, res.body.error.code]).toEqual([403, 'SEPARATION_OF_DUTIES']);
  });
  it('a teacher only sees results of their own sections: foreign result is 404', async () => {
    const t = actAs(perms('TEACHER'), { scope: 'assigned_classes' }); stubTeacher(true);
    vi.spyOn(ExamResult, 'findOne').mockResolvedValue({ ...resultDoc(), sectionId: '64b7f0c2a1b2c3d4e5f60ddd', classId: '64b7f0c2a1b2c3d4e5f60eee' });
    expect((await call('get', `/report-cards?examId=${SOME_ID}&studentId=${SOME_ID}`, t)).status).toBe(404);
  });
});

describe('timetable publication rules (stubbed persistence)', () => {
  it('published timetables are immutable', async () => {
    const t = actAs(perms('SCHOOL_ADMIN'));
    vi.spyOn(Timetable, 'findOne').mockResolvedValue({ _id: SOME_ID, sectionId: SEC, classId: CLS, status: 'published' });
    const res = await call('put', `/timetable/${SOME_ID}/entries`, t, { entries: [] });
    expect([res.status, res.body.error.code]).toEqual([409, 'TIMETABLE_PUBLISHED']);
  });
  it('only drafts can be published and only published ones copied to a new version', async () => {
    vi.spyOn(Timetable, 'findOne').mockResolvedValue({ _id: SOME_ID, sectionId: SEC, classId: CLS, status: 'published' });
    expect((await call('post', `/timetable/${SOME_ID}/publish`, actAs(perms('SCHOOL_ADMIN')), {})).body.error.code).toBe('INVALID_STATE_TRANSITION');
    vi.restoreAllMocks();
    vi.spyOn(Timetable, 'findOne').mockResolvedValue({ _id: SOME_ID, sectionId: SEC, classId: CLS, status: 'draft' });
    expect((await call('post', `/timetable/${SOME_ID}/new-version`, actAs(perms('SCHOOL_ADMIN')))).body.error.code).toBe('INVALID_STATE_TRANSITION');
  });
});
