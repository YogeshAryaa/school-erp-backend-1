import { describe, it, expect, afterEach, vi } from 'vitest';
import request from 'supertest';
import app from '../../src/app.js';
import { actAs, SOME_ID } from '../helpers/actAs.js';
import { attendanceFigures, sumFigures, belowThreshold, analyseResults, analyseSubjects } from '../../src/modules/reports/rules.js';

afterEach(() => vi.restoreAllMocks());
const get = (path, token) => request(app).get(`/api/v1${path}`).set('authorization', token);
const ENDPOINTS = ['/reports/attendance/summary?from=2026-04-01&to=2026-04-30', '/reports/attendance/low?from=2026-04-01&to=2026-04-30', `/reports/exams/${SOME_ID}/analysis`];

describe('academic reports never widen anyone\'s view', () => {
  it.each(ENDPOINTS)('%s is denied without reports.read', async (path) => {
    const res = await get(path, actAs(['attendance.read', 'results.read', 'students.read']));
    expect([res.status, res.body.error?.code]).toEqual([403, 'FORBIDDEN']);
  });
  it.each(ENDPOINTS)('%s is denied when the data permission is only scoped to assigned classes', async (path) => {
    const res = await get(path, actAs(['reports.read', 'attendance.read', 'results.read', 'students.read'], { scope: 'assigned_classes' }));
    expect([res.status, res.body.error?.code]).toEqual([403, 'FORBIDDEN']);
  });
  it('rejects a reversed or oversized date range before touching data', async () => {
    const token = actAs(['reports.read', 'attendance.read'], { scope: 'school' });
    expect((await get('/reports/attendance/summary?from=2026-05-01&to=2026-04-01', token)).status).toBe(400);
    expect((await get('/reports/attendance/summary?from=2024-01-01&to=2026-04-01', token)).status).toBe(400);
  });
});

describe('academic report rules', () => {
  it('counts attendance like the attendance module: excused and on-leave days stay out of the denominator', () => {
    expect(attendanceFigures({ present: 8, late: 1, absent: 1, excused: 3, onLeave: 2 })).toMatchObject({ countedDays: 10, percentage: 90 });
    expect(attendanceFigures().percentage).toBeNull();
    expect(sumFigures([attendanceFigures({ present: 9, absent: 1 }), attendanceFigures({ present: 5, absent: 5 })]).percentage).toBe(70);
  });
  it('flags only students with enough counted days and a low percentage, lowest first', () => {
    const rows = [{ name: 'A', percentage: 60, countedDays: 20 }, { name: 'B', percentage: 0, countedDays: 2 }, { name: 'C', percentage: 40, countedDays: 10 }, { name: 'D', percentage: 90, countedDays: 30 }, { name: 'E', percentage: null, countedDays: 0 }];
    expect(belowThreshold(rows, 75, 5).map((r) => r.name)).toEqual(['C', 'A']);
  });
  it('analyses results without counting not-applicable results as pass or fail', () => {
    const out = analyseResults([{ resultStatus: 'pass', percentage: 80, grade: 'A' }, { resultStatus: 'fail', percentage: 30, grade: 'D' }, { resultStatus: 'not_applicable', percentage: null, grade: null }]);
    expect(out).toMatchObject({ students: 3, appeared: 2, notApplicable: 1, passed: 1, failed: 1, passPercentage: 50, averagePercentage: 55, highestPercentage: 80, lowestPercentage: 30, grades: { A: 1, D: 1 } });
    expect(analyseResults([]).passPercentage).toBeNull();
  });
  it('analyses subjects: exempt rows are excluded, absent students count as failed', () => {
    const out = analyseSubjects([{ subjects: [{ subjectId: 'm', counted: true, passed: true, status: 'present', percentage: 90 }, { subjectId: 's', counted: false }] }, { subjects: [{ subjectId: 'm', counted: true, passed: false, status: 'absent', percentage: 0 }] }]);
    expect(out).toHaveLength(1); expect(out[0]).toMatchObject({ subjectId: 'm', students: 2, passed: 1, failed: 1, absent: 1, passPercentage: 50, averagePercentage: 45 });
  });
});
