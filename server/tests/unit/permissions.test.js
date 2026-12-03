import { describe, it, expect } from 'vitest';
import { flattenAccess, buildNavigation, missingForGrant } from '../../src/modules/permissions/service.js';
import { PERMISSION_CODES, isValidPermission, NAVIGATION_MODULES } from '../../src/shared/permissions/catalogue.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';

const now = new Date('2026-10-13T10:00:00Z');
const role = (key, permissions, status = 'active') => ({ _id: key, key, name: key, permissions, status });
const asg = (r, o = {}) => ({ _id: `a-${r.key}`, roleId: r, scope: { type: 'school' }, revokedAt: null, effectiveFrom: new Date('2026-01-01'), effectiveTo: null, ...o });

describe('flattenAccess (deny by default)', () => {
  it('grants permissions from active assignments', () => {
    const { grants, roles } = flattenAccess([asg(role('T', ['attendance.mark']))], now);
    expect(grants.map((g) => g.code)).toEqual(['attendance.mark']);
    expect(roles[0].key).toBe('T');
  });
  it('ignores revoked, not-yet-effective, expired and archived-role assignments', () => {
    const r = role('T', ['attendance.mark']);
    const list = [asg(r, { revokedAt: new Date('2026-02-01') }), asg(r, { effectiveFrom: new Date('2027-01-01') }),
      asg(r, { effectiveTo: new Date('2026-06-01') }), asg(role('X', ['students.read'], 'archived'))];
    expect(flattenAccess(list, now).grants).toEqual([]);
  });
  it('ignores assignments whose role did not populate (other school / deleted)', () => {
    expect(flattenAccess([{ ...asg(role('T', [])), roleId: null }], now).grants).toEqual([]);
  });
  it('combines multiple roles, keeping each grant tied to its own scope', () => {
    const { grants } = flattenAccess([asg(role('T', ['attendance.mark']), { scope: { type: 'assigned_classes' } }), asg(role('A', ['students.read']))], now);
    expect(grants.find((g) => g.code === 'attendance.mark').scope.type).toBe('assigned_classes');
    expect(grants.find((g) => g.code === 'students.read').scope.type).toBe('school');
  });
});

describe('buildNavigation', () => {
  it('is generated from actual grants, not role names', () => {
    const grants = [{ code: 'attendance.read', scope: { type: 'assigned_classes' } }, { code: 'attendance.mark', scope: { type: 'assigned_classes' } },
      { code: 'homework.publish', scope: { type: 'assigned_classes' } }];
    const nav = buildNavigation(grants);
    expect(nav.map((m) => m.key)).toEqual(['attendance', 'homework']);
    expect(nav[0]).toMatchObject({ labelKey: 'navigation.attendance', path: '/attendance', actions: ['read', 'mark'], scope: { type: 'assigned_classes' } });
  });
  it('returns no modules for no grants', () => expect(buildNavigation([])).toEqual([]));
  it('reports mixed scope when scopes differ', () => {
    const nav = buildNavigation([{ code: 'students.read', scope: { type: 'school' } }, { code: 'guardians.read', scope: { type: 'own_records' } }]);
    expect(nav[0].scope).toEqual({ type: 'mixed', types: ['school', 'own_records'] });
  });
});

describe('escalation guard', () => {
  it('lists permissions the actor lacks', () => {
    expect(missingForGrant([{ code: 'students.read' }], ['students.read', 'staff.salary.read'])).toEqual(['staff.salary.read']);
  });
});

describe('role templates', () => {
  const byKey = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, r]));
  it('only reference catalogue permissions', () => {
    for (const r of ROLE_TEMPLATES) for (const p of r.permissions) expect(isValidPermission(p), `${r.key}:${p}`).toBe(true);
  });
  it('keys are unique and every spec role family exists', () => {
    expect(new Set(ROLE_TEMPLATES.map((r) => r.key)).size).toBe(ROLE_TEMPLATES.length);
    for (const k of ['SCHOOL_ADMIN', 'PRINCIPAL', 'TEACHER', 'ACCOUNTANT', 'HR_MANAGER', 'GATE_GUARD', 'BUS_DRIVER', 'BUS_CONDUCTOR', 'PARENT', 'STUDENT', 'MAINTENANCE_TECHNICIAN', 'CANTEEN_SUPERVISOR']) expect(byKey[k]).toBeTruthy();
  });
  it('School Admin is not all-powerful (no salary/payroll approval)', () => {
    expect(byKey.SCHOOL_ADMIN.permissions).not.toContain('staff.salary.read');
    expect(byKey.SCHOOL_ADMIN.permissions).not.toContain('payroll.run.approve');
  });
  it('Accountant has no exam marks access; Teacher has no fee access; Guard has no student data', () => {
    expect(byKey.ACCOUNTANT.permissions.some((p) => p.startsWith('marks.') || p.startsWith('results.'))).toBe(false);
    expect(byKey.TEACHER.permissions.some((p) => p.startsWith('fees.') || p.startsWith('payments.'))).toBe(false);
    expect(byKey.GATE_GUARD.permissions.some((p) => p.startsWith('students.') || p.startsWith('results.') || p.startsWith('fees.'))).toBe(false);
  });
  it('Teacher default scope is assigned classes; Parent is linked children', () => {
    expect(byKey.TEACHER.defaultScope).toBe('assigned_classes');
    expect(byKey.PARENT.defaultScope).toBe('linked_children');
  });
  it('every catalogue code is reachable from some navigation module', () => {
    for (const c of PERMISSION_CODES) expect(NAVIGATION_MODULES.some((m) => m.prefixes.some((p) => c.startsWith(p))), c).toBe(true);
  });
});
