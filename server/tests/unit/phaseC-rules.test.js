import { describe, it, expect } from 'vitest';
import { computeWorkingDays } from '../../src/modules/calendar/rules.js';
import { canTransition, rangesOverlap, validateSessionDates } from '../../src/modules/academicSessions/rules.js';
import { validateBands, gradeFor } from '../../src/modules/grading/rules.js';
import { isValidParent } from '../../src/modules/locations/rules.js';
import { flattenForSet, changedFields, pick } from '../../src/shared/database/scoped.js';
import { dateOnly } from '../../src/shared/validation/common.js';
import { updateSettingsBody, updateSchoolBody } from '../../src/modules/schools/validation.js';
import { buildNavigation, flattenAccess } from '../../src/modules/permissions/service.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';

const d = (s) => new Date(`${s}T00:00:00Z`);

describe('working days', () => {
  // 2026-10-12 is a Monday; 2026-10-18 is a Sunday
  const base = { from: d('2026-10-12'), to: d('2026-10-18') };
  it('excludes weekly off days', () => expect(computeWorkingDays(base)).toHaveLength(6));
  it('holidays remove days; a holiday beats a working_day override', () => {
    const events = [{ type: 'holiday', startDate: d('2026-10-13'), endDate: d('2026-10-14') }, { type: 'working_day', startDate: d('2026-10-13'), endDate: d('2026-10-13') }];
    expect(computeWorkingDays({ ...base, events })).not.toContain('2026-10-13');
    expect(computeWorkingDays({ ...base, events })).toHaveLength(4);
  });
  it('working_day override turns a Sunday into a working day', () => {
    const days = computeWorkingDays({ ...base, events: [{ type: 'working_day', startDate: d('2026-10-18'), endDate: d('2026-10-18') }] });
    expect(days).toContain('2026-10-18');
  });
  it('supports a 6-day-off pattern (Sat+Sun)', () => expect(computeWorkingDays({ ...base, weeklyOffDays: [0, 6] })).toHaveLength(5));
});

describe('academic session rules', () => {
  it('allows only the defined lifecycle', () => {
    expect(canTransition('planned', 'active')).toBe(true);
    expect(canTransition('active', 'closed')).toBe(true);
    for (const [a, b] of [['closed', 'active'], ['active', 'planned'], ['planned', 'closed'], ['archived', 'active'], ['active', 'archived']]) expect(canTransition(a, b), `${a}->${b}`).toBe(false);
  });
  it('detects overlap including shared boundary day', () => {
    expect(rangesOverlap({ startDate: d('2026-04-01'), endDate: d('2027-03-31') }, { startDate: d('2027-03-31'), endDate: d('2028-03-30') })).toBe(true);
    expect(rangesOverlap({ startDate: d('2026-04-01'), endDate: d('2027-03-31') }, { startDate: d('2027-04-01'), endDate: d('2028-03-31') })).toBe(false);
  });
  it('validates date ranges', () => {
    expect(() => validateSessionDates({ startDate: d('2026-04-01'), endDate: d('2027-03-31') })).not.toThrow();
    expect(() => validateSessionDates({ startDate: d('2026-04-01'), endDate: d('2026-04-01') })).toThrow();
    expect(() => validateSessionDates({ startDate: d('2026-04-01'), endDate: d('2026-04-10') })).toThrow();
    expect(() => validateSessionDates({ startDate: d('2026-04-01'), endDate: d('2028-12-31') })).toThrow();
  });
});

describe('grading bands', () => {
  const good = [{ grade: 'A', minPercent: 81, maxPercent: 100 }, { grade: 'B', minPercent: 61, maxPercent: 80 }, { grade: 'C', minPercent: 33, maxPercent: 60 }, { grade: 'D', minPercent: 0, maxPercent: 32 }];
  it('accepts bands that tile 0-100', () => expect(validateBands(good)).toEqual([]));
  it('reports gaps, overlaps, bad ends and duplicate grades', () => {
    expect(validateBands([{ grade: 'A', minPercent: 50, maxPercent: 100 }, { grade: 'B', minPercent: 0, maxPercent: 40 }]).join()).toMatch(/Gap/);
    expect(validateBands([{ grade: 'A', minPercent: 40, maxPercent: 100 }, { grade: 'B', minPercent: 0, maxPercent: 45 }]).join()).toMatch(/overlap/);
    expect(validateBands([{ grade: 'A', minPercent: 1, maxPercent: 99 }]).length).toBe(2);
    expect(validateBands([{ grade: 'A', minPercent: 51, maxPercent: 100 }, { grade: 'A', minPercent: 0, maxPercent: 50 }]).join()).toMatch(/Duplicate/);
  });
  it('looks up grades at the boundaries without gaps for fractional percentages', () => {
    expect(gradeFor(good, 100)).toBe('A'); expect(gradeFor(good, 80.9)).toBe('B'); expect(gradeFor(good, 0)).toBe('D'); expect(gradeFor(good, 32.9)).toBe('D');
  });
});

describe('location hierarchy', () => {
  it('enforces parent types', () => {
    expect(isValidParent('campus', null)).toBe(true);
    expect(isValidParent('room', 'floor')).toBe(true);
    expect(isValidParent('floor', null)).toBe(false);
    expect(isValidParent('campus', 'building')).toBe(false);
  });
});

describe('helpers and validators', () => {
  it('flattenForSet makes dotted paths and keeps arrays whole', () => {
    expect(flattenForSet({ a: { b: 1, c: { d: [1, 2] } }, e: 'x' })).toEqual({ 'a.b': 1, 'a.c.d': [1, 2], e: 'x' });
  });
  it('changedFields reports only differences; pick ignores undefined', () => {
    expect(changedFields({ a: 1, b: 2 }, { a: 1, b: 3 }, ['a', 'b'])).toEqual({ b: { from: 2, to: 3 } });
    expect(pick({ a: 1, b: undefined }, ['a', 'b'])).toEqual({ a: 1 });
  });
  it('dateOnly rejects impossible dates', () => {
    expect(dateOnly.safeParse('2026-02-30').success).toBe(false);
    expect(dateOnly.safeParse('2026-13-01').success).toBe(false);
    expect(dateOnly.safeParse('26-1-1').success).toBe(false);
    expect(dateOnly.parse('2026-04-01').toISOString()).toBe('2026-04-01T00:00:00.000Z');
  });
  it('settings schema is strict and bounded', () => {
    expect(updateSettingsBody.safeParse({ fees: { dueDayOfMonth: 31 } }).success).toBe(false);
    expect(updateSettingsBody.safeParse({ approvals: { refund: { required: false }, hacker: {} } }).success).toBe(false);
    expect(updateSettingsBody.safeParse({ calendar: { weeklyOffDays: [0, 0] } }).success).toBe(false);
    expect(updateSettingsBody.safeParse({}).success).toBe(false);
    expect(updateSettingsBody.safeParse({ attendance: { minimumPercentage: 75 }, calendar: { weeklyOffDays: [0, 6] } }).success).toBe(true);
  });
  it('school profile cannot change code/status/currency and validates timezone', () => {
    expect(updateSchoolBody.safeParse({ code: 'x' }).success).toBe(false);
    expect(updateSchoolBody.safeParse({ status: 'archived' }).success).toBe(false);
    expect(updateSchoolBody.safeParse({ timezone: 'Mars/Base' }).success).toBe(false);
    expect(updateSchoolBody.safeParse({ timezone: 'Asia/Kolkata', address: { pincode: '452001' } }).success).toBe(true);
  });
});

describe('role templates after Phase C', () => {
  const byKey = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, r]));
  it('Principal can oversee but not read salaries', () => {
    expect(byKey.PRINCIPAL.permissions).not.toContain('staff.salary.read');
    expect(byKey.PRINCIPAL.permissions).toContain('academic_sessions.read');
  });
  it('Teacher can read structure but not manage it', () => {
    expect(byKey.TEACHER.permissions).toEqual(expect.arrayContaining(['classes.read', 'sections.read', 'calendar.read']));
    expect(byKey.TEACHER.permissions.some((p) => /\.(create|manage|close|update)$/.test(p) && /^(classes|sections|calendar|academic_sessions|grading|locations|schools)\./.test(p))).toBe(false);
  });
  it('Admin navigation includes administration and academics; Parent only the portal', () => {
    const nav = (key) => buildNavigation(flattenAccess([{ _id: 'a', roleId: { _id: key, key, name: key, status: 'active', permissions: byKey[key].permissions }, scope: { type: byKey[key].defaultScope }, revokedAt: null }]).grants).map((m) => m.key);
    expect(nav('SCHOOL_ADMIN')).toEqual(expect.arrayContaining(['administration', 'academics', 'students']));
    expect(nav('PARENT')).toEqual(['parentPortal']);
  });
});
