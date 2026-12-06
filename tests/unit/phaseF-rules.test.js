import { describe, it, expect } from 'vitest';
import { periodsOverlap, evaluateTimetable, dateRangesOverlap } from '../../src/modules/timetable/rules.js';
import { attendanceSummary, sessionDateProblem, validateMarks, unmarked, withinCorrectionWindow, monthKey } from '../../src/modules/attendance/rules.js';
import { computeResult, validateMarkEntries, hasAtMost2Decimals, canMoveExamSubject } from '../../src/modules/examinations/rules.js';
import { sectionScopeFrom, canAccessSection } from '../../src/modules/academics/teacherScope.js';
import { localDateString, schoolToday, hhmmToMinutes } from '../../src/shared/utils/dates.js';
import { reportQuery } from '../../src/modules/attendance/validation.js';
import { scheduleBody, reviewBody, marksBody } from '../../src/modules/examinations/validation.js';
import { periodBody, entriesBody } from '../../src/modules/timetable/validation.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';

const oid = '64b7f0c2a1b2c3d4e5f60099';
const by = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, r]));

describe('school-local dates', () => {
  it('uses the school timezone, not server time', () => {
    const t = new Date('2026-10-14T20:00:00Z'); // 01:30 on the 15th in India
    expect(localDateString(t, 'Asia/Kolkata')).toBe('2026-10-15');
    expect(localDateString(t, 'UTC')).toBe('2026-10-14');
    expect(localDateString(t, 'America/Los_Angeles')).toBe('2026-10-14');
    expect(schoolToday('Asia/Kolkata', t).toISOString()).toBe('2026-10-15T00:00:00.000Z');
  });
  it('hhmm helper', () => expect(hhmmToMinutes('09:30')).toBe(570));
});

describe('timetable rules', () => {
  it('periods overlap only when ranges intersect', () => {
    const p = (s, e) => ({ startTime: s, endTime: e });
    expect(periodsOverlap(p('09:00', '09:45'), p('09:30', '10:15'))).toBe(true);
    expect(periodsOverlap(p('09:00', '09:45'), p('09:45', '10:30'))).toBe(false);
  });
  it('effective date ranges', () => {
    const d = (s) => new Date(`${s}T00:00:00Z`);
    expect(dateRangesOverlap({ effectiveFrom: d('2026-04-01'), effectiveTo: d('2026-09-30') }, { effectiveFrom: d('2026-10-01'), effectiveTo: null })).toBe(false);
    expect(dateRangesOverlap({ effectiveFrom: d('2026-04-01'), effectiveTo: null }, { effectiveFrom: d('2026-10-01'), effectiveTo: null })).toBe(true);
  });
  const periods = new Map([['p1', { status: 'active', isBreak: false }], ['p2', { status: 'active', isBreak: false }], ['brk', { status: 'active', isBreak: true }], ['old', { status: 'archived', isBreak: false }]]);
  const ctx = (extra = {}) => ({ weeklyOffDays: [0], periods, assignments: new Set(['math|t1', 'sci|t2']), others: [], ...extra });
  const e = (o) => ({ dayOfWeek: 1, periodId: 'p1', subjectId: 'math', teacherStaffId: 't1', roomId: null, ...o });
  it('accepts a clean timetable', () => expect(evaluateTimetable([e(), e({ periodId: 'p2', subjectId: 'sci', teacherStaffId: 't2' })], ctx()).valid).toBe(true));
  it('reports every class of error', () => {
    const codes = (entries) => evaluateTimetable(entries, ctx()).errors.map((x) => x.code);
    expect(codes([e(), e()])).toContain('DUPLICATE_SLOT');
    expect(codes([e({ dayOfWeek: 0 })])).toContain('WEEKLY_OFF_DAY');
    expect(codes([e({ periodId: 'brk' })])).toContain('BREAK_PERIOD');
    expect(codes([e({ periodId: 'old' })])).toContain('UNKNOWN_PERIOD');
    expect(codes([e({ periodId: 'zzz' })])).toContain('UNKNOWN_PERIOD');
    expect(codes([e({ teacherStaffId: 't2' })])).toContain('TEACHER_NOT_ASSIGNED'); // t2 does not teach math here
  });
  it('detects teacher and room double-booking against other published timetables', () => {
    const others = [{ timetableId: 'tt9', sectionId: 'secB', dayOfWeek: 1, periodId: 'p1', teacherStaffId: 't1', roomId: 'r1' }];
    const r = evaluateTimetable([e({ roomId: 'r1' })], ctx({ others }));
    expect(r.conflicts.map((c) => c.type).sort()).toEqual(['ROOM', 'TEACHER']);
    expect(r.valid).toBe(false);
    expect(evaluateTimetable([e({ dayOfWeek: 2 })], ctx({ others })).conflicts).toEqual([]); // other day is fine
    expect(evaluateTimetable([e({ roomId: 'r2' })], ctx({ others: [{ ...others[0], teacherStaffId: 'tX' }] })).conflicts).toEqual([]);
  });
});

describe('attendance rules', () => {
  const recs = (...s) => s.map((status) => ({ status }));
  it('percentage counts present+late over present+late+absent; excused and on_leave are excluded', () => {
    const s = attendanceSummary(recs('present', 'present', 'late', 'absent', 'excused', 'on_leave'));
    expect(s).toMatchObject({ total: 6, present: 2, late: 1, absent: 1, excused: 1, onLeave: 1, countedDays: 4, percentage: 75 });
  });
  it('percentage is null with nothing to count and rounds to 2 dp', () => {
    expect(attendanceSummary(recs('excused')).percentage).toBeNull();
    expect(attendanceSummary(recs('present', 'absent', 'absent')).percentage).toBe(33.33);
  });
  it('session dates: no future, none outside the window', () => {
    expect(sessionDateProblem('2026-10-15', '2026-10-14', 7)?.code).toBe('FUTURE_DATE');
    expect(sessionDateProblem('2026-10-14', '2026-10-14', 7)).toBeNull();
    expect(sessionDateProblem('2026-10-07', '2026-10-14', 7)).toBeNull();
    expect(sessionDateProblem('2026-10-06', '2026-10-14', 7)?.code).toBe('DATE_OUT_OF_WINDOW');
    expect(withinCorrectionWindow('2026-10-06', '2026-10-14', 7)).toBe(false);
  });
  it('marking payload validation: duplicates, strangers, arrival time on absent', () => {
    const roster = new Set(['a', 'b']);
    expect(validateMarks([{ studentId: 'a', status: 'present' }, { studentId: 'b', status: 'late', arrivalTime: '09:10' }], roster)).toEqual([]);
    const p = validateMarks([{ studentId: 'a', status: 'present' }, { studentId: 'a', status: 'absent' }, { studentId: 'z', status: 'present' }, { studentId: 'b', status: 'absent', arrivalTime: '09:00' }], roster);
    expect(p.map((x) => x.message)).toEqual(['Duplicate student in payload', 'Student is not enrolled in this section', 'Arrival time only applies to present or late']);
  });
  it('unmarked + month key', () => {
    expect(unmarked(new Set(['a', 'b', 'c']), new Set(['b']))).toEqual(['a', 'c']);
    expect(monthKey(new Date('2026-10-14T00:00:00Z'))).toBe('2026-10');
  });
  it('report query needs exactly one subject and a sane range', () => {
    const base = { from: '2026-04-01', to: '2026-04-30' };
    expect(reportQuery.safeParse({ ...base, studentId: oid }).success).toBe(true);
    expect(reportQuery.safeParse({ ...base }).success).toBe(false);
    expect(reportQuery.safeParse({ ...base, studentId: oid, sectionId: oid }).success).toBe(false);
    expect(reportQuery.safeParse({ studentId: oid, from: '2026-04-30', to: '2026-04-01' }).success).toBe(false);
    expect(reportQuery.safeParse({ studentId: oid, from: '2024-01-01', to: '2026-04-01' }).success).toBe(false);
  });
});

describe('exam marks and results', () => {
  const roster = new Set(['s1', 's2', 's3']);
  it('validates marks entries', () => {
    expect(validateMarkEntries([{ studentId: 's1', status: 'present', marks: 80.5 }, { studentId: 's2', status: 'absent' }, { studentId: 's3', status: 'exempt' }], { maxMarks: 100, rosterIds: roster })).toEqual([]);
    const msgs = (entries) => validateMarkEntries(entries, { maxMarks: 100, rosterIds: roster }).map((p) => p.message);
    expect(msgs([{ studentId: 's1', status: 'present', marks: 100.5 }])[0]).toMatch(/exceed/);
    expect(msgs([{ studentId: 's1', status: 'present', marks: -1 }])[0]).toMatch(/negative/);
    expect(msgs([{ studentId: 's1', status: 'present', marks: 80.555 }])[0]).toMatch(/decimal/);
    expect(msgs([{ studentId: 's1', status: 'present' }])[0]).toMatch(/required/);
    expect(msgs([{ studentId: 's1', status: 'absent', marks: 10 }])[0]).toMatch(/empty/);
    expect(msgs([{ studentId: 'x', status: 'present', marks: 5 }])[0]).toMatch(/not enrolled/);
    expect(msgs([{ studentId: 's1', status: 'present', marks: 5 }, { studentId: 's1', status: 'present', marks: 6 }])[0]).toMatch(/Duplicate/);
    expect(hasAtMost2Decimals(0.1 + 0.2)).toBe(true); // float noise is tolerated, real third decimals are not
  });
  const scheme = { passPercentage: 33, bands: [{ grade: 'A', minPercent: 81, maxPercent: 100 }, { grade: 'B', minPercent: 61, maxPercent: 80 }, { grade: 'C', minPercent: 33, maxPercent: 60 }, { grade: 'D', minPercent: 0, maxPercent: 32 }] };
  const sub = (o) => ({ subjectId: 's', maxMarks: 100, passMarks: 33, status: 'present', marks: 70, ...o });
  it('computes totals, percentage, grade and pass with exact arithmetic', () => {
    const r = computeResult([sub({ subjectId: 'm', marks: 90.5 }), sub({ subjectId: 'e', marks: 45.25 })], scheme);
    expect(r).toMatchObject({ totalObtained: 135.75, totalMax: 200, percentage: 67.88, grade: 'B', resultStatus: 'pass' });
    expect(r.subjects[0]).toMatchObject({ percentage: 90.5, grade: 'A', passed: true });
  });
  it('fails when any subject is below its pass mark even if the overall percentage is high', () => {
    const r = computeResult([sub({ marks: 100 }), sub({ marks: 100 }), sub({ marks: 20 })], scheme);
    expect(r.percentage).toBeGreaterThan(33); expect(r.resultStatus).toBe('fail');
  });
  it('fails when the overall percentage is under the scheme pass percentage', () => {
    const strict = { ...scheme, passPercentage: 50 };
    expect(computeResult([sub({ marks: 40, passMarks: 33 })], strict).resultStatus).toBe('fail');
  });
  it('absent scores zero and fails; exempt is excluded entirely', () => {
    const a = computeResult([sub({ marks: 80 }), sub({ status: 'absent', marks: null })], scheme);
    expect(a.subjects[1]).toMatchObject({ marks: 0, passed: false }); expect(a.totalMax).toBe(200); expect(a.resultStatus).toBe('fail');
    const x = computeResult([sub({ marks: 80 }), sub({ status: 'exempt', marks: null })], scheme);
    expect(x.totalMax).toBe(100); expect(x.resultStatus).toBe('pass'); expect(x.subjects[1].counted).toBe(false);
    expect(computeResult([sub({ status: 'exempt', marks: null })], scheme).resultStatus).toBe('not_applicable');
  });
  it('is stable for awkward decimals', () => {
    const r = computeResult([sub({ maxMarks: 3, passMarks: 1, marks: 1 }), sub({ maxMarks: 3, passMarks: 1, marks: 2 })], scheme);
    expect(r).toMatchObject({ totalObtained: 3, totalMax: 6, percentage: 50 });
  });
  it('exam-subject state machine', () => {
    expect(canMoveExamSubject('draft', 'submitted')).toBe(true); expect(canMoveExamSubject('submitted', 'approved')).toBe(true); expect(canMoveExamSubject('submitted', 'draft')).toBe(true);
    for (const [a, b] of [['draft', 'approved'], ['approved', 'draft'], ['approved', 'submitted']]) expect(canMoveExamSubject(a, b), `${a}->${b}`).toBe(false);
  });
});

describe('section scope', () => {
  const g = (type, extra = {}) => ({ scope: { type, ...extra } });
  it('school wins; teachers get their sections; refs work; nothing otherwise', () => {
    expect(sectionScopeFrom([g('school')])).toEqual({ mode: 'all' });
    const s = sectionScopeFrom([g('assigned_classes'), g('class', { refs: ['c1'] })], ['s1']);
    expect(s).toEqual({ mode: 'limited', sectionIds: ['s1'], classIds: ['c1'] });
    expect(canAccessSection(s, { _id: 's1', classId: 'cX' })).toBe(true);
    expect(canAccessSection(s, { _id: 's9', classId: 'c1' })).toBe(true);
    expect(canAccessSection(s, { _id: 's9', classId: 'cX' })).toBe(false);
    expect(sectionScopeFrom([g('assigned_classes')], []).mode).toBe('none');
    expect(sectionScopeFrom([g('own_records'), g('linked_children')], ['s1']).mode).toBe('none');
  });
});

describe('request schemas', () => {
  it('periods and timetable entries', () => {
    expect(periodBody.safeParse({ name: 'P1', order: 1, startTime: '09:00', endTime: '09:45' }).success).toBe(true);
    expect(periodBody.safeParse({ name: 'P1', order: 1, startTime: '10:00', endTime: '09:45' }).success).toBe(false);
    expect(periodBody.safeParse({ name: 'P1', order: 1, startTime: '9:00', endTime: '10:00' }).success).toBe(false);
    expect(entriesBody.safeParse({ entries: [{ dayOfWeek: 7, periodId: oid, subjectId: oid, teacherStaffId: oid }] }).success).toBe(false);
    expect(entriesBody.safeParse({ entries: [{ dayOfWeek: 1, periodId: oid, subjectId: oid, teacherStaffId: oid, classId: oid }] }).success).toBe(false);
  });
  it('exam schedule, marks and review bodies', () => {
    const entry = { sectionId: oid, subjectId: oid, maxMarks: 100, passMarks: 33, examDate: '2026-11-10' };
    expect(scheduleBody.safeParse({ entries: [entry] }).success).toBe(true);
    expect(scheduleBody.safeParse({ entries: [{ ...entry, passMarks: 101 }] }).success).toBe(false);
    expect(marksBody.safeParse({ entries: [{ studentId: oid, status: 'present', marks: 50 }] }).success).toBe(true);
    expect(marksBody.safeParse({ entries: [{ studentId: oid, status: 'cheated', marks: 50 }] }).success).toBe(false);
    expect(reviewBody.safeParse({ decision: 'return' }).success).toBe(false); // returning needs a note
    expect(reviewBody.safeParse({ decision: 'approve' }).success).toBe(true);
  });
});

describe('role templates after Phase F', () => {
  it('teachers mark and submit attendance but cannot correct or lock it', () => {
    expect(by.TEACHER.permissions).toEqual(expect.arrayContaining(['attendance.mark', 'attendance.submit', 'marks.enter']));
    for (const p of ['attendance.correct', 'attendance.lock', 'marks.review', 'results.publish', 'results.correct', 'timetable.manage']) expect(by.TEACHER.permissions).not.toContain(p);
  });
  it('only the Principal can publish and correct results by default; admin cannot correct', () => {
    expect(ROLE_TEMPLATES.filter((r) => r.permissions.includes('results.publish')).map((r) => r.key).sort()).toEqual(['PRINCIPAL', 'SCHOOL_ADMIN']);
    expect(ROLE_TEMPLATES.filter((r) => r.permissions.includes('results.correct')).map((r) => r.key)).toEqual(['PRINCIPAL']);
  });
  it('accountant has no exam or attendance access; coordinator reviews marks and corrects attendance', () => {
    expect(by.ACCOUNTANT.permissions.some((p) => /^(marks|results|attendance|exams|timetable)\./.test(p))).toBe(false);
    expect(by.ACADEMIC_COORDINATOR.permissions).toEqual(expect.arrayContaining(['marks.review', 'attendance.correct', 'attendance.lock', 'exams.manage']));
  });
});
