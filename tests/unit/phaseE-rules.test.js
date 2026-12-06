import { describe, it, expect } from 'vitest';
import { canChangeStatus, statusAllowsAccess, contractsOverlap, validateContractShape, credentialState, expiresWithin, scopeToStaffFilter, wouldCreateCycle, STATUS_TRANSITIONS } from '../../src/modules/staff/rules.js';
import { scopeToFilter } from '../../src/modules/students/rules.js';
import * as v from '../../src/modules/staff/validation.js';
import { Staff } from '../../src/modules/staff/model.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { PERMISSION_SET } from '../../src/shared/permissions/catalogue.js';
import { DEFAULT_JOB_ROLES } from '../../src/modules/jobRoles/model.js';

const d = (s) => new Date(`${s}T00:00:00Z`);
const oid = '64b7f0c2a1b2c3d4e5f60099';
const by = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, r]));

describe('employment status lifecycle and access policy', () => {
  it('allows the intended transitions only', () => {
    for (const [a, b] of [['active', 'suspended'], ['suspended', 'active'], ['active', 'resigned'], ['resigned', 'exited'], ['resigned', 'active'], ['terminated', 'exited'], ['active', 'terminated']]) expect(canChangeStatus(a, b), `${a}->${b}`).toBe(true);
    for (const [a, b] of [['terminated', 'active'], ['exited', 'active'], ['exited', 'suspended'], ['active', 'exited'], ['terminated', 'suspended']]) expect(canChangeStatus(a, b), `${a}->${b}`).toBe(false);
    expect(STATUS_TRANSITIONS.exited).toEqual([]);
  });
  it('login is kept while active or serving notice and removed otherwise', () => {
    expect(['active', 'resigned'].every(statusAllowsAccess)).toBe(true);
    expect(['suspended', 'terminated', 'exited'].some(statusAllowsAccess)).toBe(false);
  });
});

describe('contracts', () => {
  it('detects overlap including open-ended contracts', () => {
    expect(contractsOverlap({ startDate: d('2026-01-01'), endDate: d('2026-12-31') }, { startDate: d('2026-12-31'), endDate: null })).toBe(true);
    expect(contractsOverlap({ startDate: d('2026-01-01'), endDate: d('2026-06-30') }, { startDate: d('2026-07-01'), endDate: null })).toBe(false);
    expect(contractsOverlap({ startDate: d('2020-01-01'), endDate: null }, { startDate: d('2030-01-01'), endDate: null })).toBe(true);
  });
  it('validates shape per type', () => {
    expect(() => validateContractShape({ type: 'permanent', startDate: d('2026-01-01') })).not.toThrow();
    expect(() => validateContractShape({ type: 'permanent', startDate: d('2026-01-01'), endDate: d('2027-01-01') })).toThrow();
    expect(() => validateContractShape({ type: 'fixed_term', startDate: d('2026-01-01') })).toThrow();
    expect(() => validateContractShape({ type: 'substitute', startDate: d('2026-02-01'), endDate: d('2026-01-01') })).toThrow();
    expect(() => validateContractShape({ type: 'contract', startDate: d('2026-01-01'), endDate: d('2026-12-31') })).not.toThrow();
  });
});

describe('credentials', () => {
  const today = d('2026-10-14');
  it('a verified credential past expiry is reported expired; others keep their status', () => {
    expect(credentialState({ status: 'verified', expiresOn: d('2026-10-01') }, today)).toBe('expired');
    expect(credentialState({ status: 'verified', expiresOn: d('2027-01-01') }, today)).toBe('verified');
    expect(credentialState({ status: 'pending', expiresOn: d('2026-10-01') }, today)).toBe('pending');
    expect(credentialState({ status: 'verified' }, today)).toBe('verified');
  });
  it('expiry window excludes already-expired and far-future', () => {
    expect(expiresWithin({ expiresOn: d('2026-11-01') }, 30, today)).toBe(true);
    expect(expiresWithin({ expiresOn: d('2026-10-01') }, 30, today)).toBe(false);
    expect(expiresWithin({ expiresOn: d('2027-06-01') }, 30, today)).toBe(false);
    expect(expiresWithin({}, 30, today)).toBe(false);
  });
});

describe('staff scope', () => {
  const g = (type, extra = {}) => ({ scope: { type, ...extra } });
  it('school-wide sees all; department scope filters by refs; own records filters by login; others none', () => {
    expect(scopeToStaffFilter([g('school')], 'u1')).toEqual({ mode: 'all' });
    expect(scopeToStaffFilter([g('department', { refs: ['d1'] })], 'u1')).toEqual({ mode: 'filter', filter: { departmentId: { $in: ['d1'] } } });
    expect(scopeToStaffFilter([g('own_records')], 'u1')).toEqual({ mode: 'filter', filter: { userId: 'u1' } });
    expect(scopeToStaffFilter([g('department', { refs: ['d1'] }), g('own_records')], 'u1').filter.$or).toHaveLength(2);
    for (const t of ['assigned_classes', 'linked_children', 'class']) expect(scopeToStaffFilter([g(t, { refs: ['x'] })], 'u1').mode).toBe('none');
    expect(scopeToStaffFilter([g('department')], 'u1').mode).toBe('none'); // department scope with no refs grants nothing
    expect(scopeToStaffFilter([], 'u1').mode).toBe('none');
  });
});

describe('student scope for teachers', () => {
  const g = (type, extra = {}) => ({ scope: { type, ...extra } });
  it('assigned_classes resolves to the teacher\'s sections; no assignments means no access', () => {
    expect(scopeToFilter([g('assigned_classes')], { teacherSectionIds: ['s1', 's2'] })).toEqual({ mode: 'filter', filter: { 'current.sectionId': { $in: ['s1', 's2'] } } });
    expect(scopeToFilter([g('assigned_classes')], { teacherSectionIds: [] }).mode).toBe('none');
  });
  it('section/class refs work; school wins; own/linked scopes stay denied', () => {
    expect(scopeToFilter([g('section', { refs: ['s9'] })]).filter).toEqual({ 'current.sectionId': { $in: ['s9'] } });
    expect(scopeToFilter([g('class', { refs: ['c1'] })]).filter).toEqual({ 'current.classId': { $in: ['c1'] } });
    expect(scopeToFilter([g('assigned_classes'), g('school')], { teacherSectionIds: ['s1'] })).toEqual({ mode: 'all' });
    for (const t of ['own_records', 'linked_children']) expect(scopeToFilter([g(t)]).mode).toBe('none');
  });
});

describe('supervisor cycle detection', () => {
  const chain = { c: 'b', b: 'a', a: null };
  const get = async (id) => chain[id];
  it('rejects self and indirect cycles, allows valid reporting lines', async () => {
    expect(await wouldCreateCycle('x', 'x', get)).toBe(true);
    expect(await wouldCreateCycle('a', 'c', get)).toBe(true);   // a -> c -> b -> a
    expect(await wouldCreateCycle('d', 'c', get)).toBe(false);
  });
  it('terminates on pre-existing corrupt cycles', async () => {
    expect(await wouldCreateCycle('z', 'p', async (id) => (id === 'p' ? 'q' : 'p'))).toBe(false);
  });
});

describe('schemas and model', () => {
  const base = { firstName: 'Ravi', lastName: 'Kumar', jobRoleId: oid, employmentType: 'permanent', joiningDate: '2026-04-01' };
  it('staff creation is strict and cannot carry salary or status', () => {
    expect(v.createBody.safeParse(base).success).toBe(true);
    for (const extra of [{ salary: 50000 }, { status: 'active' }, { userId: oid }, { accessDisabledByStatus: true }, { schoolId: oid }]) expect(v.createBody.safeParse({ ...base, ...extra }).success, JSON.stringify(extra)).toBe(false);
    expect(v.createBody.safeParse({ ...base, employmentType: 'intern' }).success).toBe(false);
    expect(v.createBody.safeParse({ ...base, emergencyContacts: Array(4).fill({ name: 'Ab', relationship: 'x1', phone: '9876543210' }) }).success).toBe(false);
  });
  it('the Staff document has no salary field anywhere', () => {
    expect(Staff.schema.path('salary')).toBeUndefined();
    expect(Object.keys(Staff.schema.paths).some((p) => /salary|pay|wage/i.test(p))).toBe(false);
  });
  it('salary, status, contract and assignment bodies are validated', () => {
    expect(v.salaryBody.safeParse({ amountPaise: 4500000, effectiveFrom: '2026-04-01', reason: 'Annual revision' }).success).toBe(true);
    expect(v.salaryBody.safeParse({ amountPaise: 45000.5, effectiveFrom: '2026-04-01', reason: 'Annual revision' }).success).toBe(false); // integer paise only
    expect(v.salaryBody.safeParse({ amountPaise: -1, effectiveFrom: '2026-04-01', reason: 'Annual revision' }).success).toBe(false);
    expect(v.statusBody.safeParse({ status: 'suspended', effectiveDate: '2026-10-01' }).success).toBe(false); // reason required
    expect(v.assignmentBody.safeParse({ staffId: oid, type: 'department', title: 'Move', startDate: '2026-10-01' }).success).toBe(false);
    expect(v.assignmentBody.safeParse({ staffId: oid, type: 'duty', title: 'Gate duty', startDate: '2026-10-01' }).success).toBe(true);
  });
  it('default job roles: unique codes, only teaching-capable roles can teach', () => {
    expect(new Set(DEFAULT_JOB_ROLES.map((r) => r.code)).size).toBe(DEFAULT_JOB_ROLES.length);
    const teachers = DEFAULT_JOB_ROLES.filter((r) => r.canTeach).map((r) => r.code);
    expect(teachers).toEqual(expect.arrayContaining(['TEACHER']));
    for (const code of ['DRIVER', 'GUARD', 'ACCOUNTANT', 'HOUSEKEEPER']) expect(teachers).not.toContain(code);
  });
});

describe('role templates after Phase E', () => {
  it('only HR Manager holds salary access by default; admin and principal do not', () => {
    expect(ROLE_TEMPLATES.filter((r) => r.permissions.includes('staff.salary.read')).map((r) => r.key)).toEqual(['HR_MANAGER']);
    expect(ROLE_TEMPLATES.filter((r) => r.permissions.includes('staff.salary.update')).map((r) => r.key)).toEqual(['HR_MANAGER']);
  });
  it('HR cannot approve payroll; teacher can read but not manage assignments', () => {
    expect(by.HR_MANAGER.permissions).not.toContain('payroll.run.approve');
    expect(by.TEACHER.permissions).toContain('subject_assignments.read');
    expect(by.TEACHER.permissions).not.toContain('subject_assignments.manage');
    expect(by.ACADEMIC_COORDINATOR.permissions).toContain('subject_assignments.manage');
  });
  it('non-HR operational roles have no staff directory access', () => {
    for (const k of ['GATE_GUARD', 'BUS_DRIVER', 'HOUSEKEEPING_WORKER', 'PARENT', 'STUDENT', 'ACCOUNTANT']) expect(by[k].permissions.some((p) => /^(staff|departments|job_roles)\./.test(p)), k).toBe(false);
  });
  it('every template permission exists in the catalogue', () => {
    for (const r of ROLE_TEMPLATES) for (const p of r.permissions) expect(PERMISSION_SET.has(p), `${r.key}:${p}`).toBe(true);
  });
});
