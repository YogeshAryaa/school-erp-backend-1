import { describe, it, expect } from 'vitest';
import { canMoveVisitor, canMoveIncident, isVisitorOverdue, normaliseVehicleNumber, reviewerConflict, shapeIncident, gateStudentView } from '../../src/modules/security/rules.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
const by = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, r]));
describe('security rules', () => {
  it('visitor and incident state machines', () => {
    expect(canMoveVisitor('expected', 'checkedIn') && canMoveVisitor('checkedIn', 'checkedOut') && canMoveVisitor('overdue', 'checkedOut') && canMoveVisitor('expected', 'denied')).toBe(true);
    for (const [a, b] of [['denied', 'checkedIn'], ['checkedOut', 'checkedIn'], ['expected', 'checkedOut'], ['checkedIn', 'denied']]) expect(canMoveVisitor(a, b), `${a}->${b}`).toBe(false);
    for (const [a, b] of [['reported', 'closed'], ['closed', 'reported'], ['resolved', 'assigned'], ['reported', 'resolved']]) expect(canMoveIncident(a, b), `${a}->${b}`).toBe(false);
  });
  it('overdue visitors, vehicle numbers, reviewer conflicts, restricted fields, minimal gate view', () => {
    const now = new Date('2026-11-04T18:00:00Z');
    expect([isVisitorOverdue({ status: 'checkedIn', checkInAt: new Date('2026-11-04T09:00:00Z') }, now, 8), isVisitorOverdue({ status: 'checkedIn', checkInAt: new Date('2026-11-04T11:00:00Z') }, now, 8)]).toEqual([true, false]);
    expect(normaliseVehicleNumber('mp 04-ab 1234')).toBe('MP04AB1234');
    expect(reviewerConflict({ involvedPeople: [{ kind: 'staff', refId: 's1' }], reporterUserId: 'u1', reviewerStaffId: 's1', reviewerUserId: 'u9' })).toMatch(/involved/); expect(reviewerConflict({ involvedPeople: [], reporterUserId: 'u1', reviewerStaffId: 's2', reviewerUserId: 'u1' })).toMatch(/reported/);
    const inc = { reportedBy: 'u1', restrictedDescription: 'secret', involvedPeople: [{}], history: [] };
    expect(shapeIncident(inc, { restricted: false, userId: 'u2' }).restrictedDescription).toBeUndefined(); expect(shapeIncident(inc, { restricted: true, userId: 'u2' }).restrictedDescription).toBe('secret'); expect(shapeIncident(inc, { restricted: false, userId: 'u1' }).restrictedDescription).toBe('secret');
    expect(Object.keys(gateStudentView({ _id: 1, firstName: 'A', lastName: 'B', admissionNumber: 'X', dateOfBirth: 'd', medicalAlert: 'm' }, 'C5', 'A')).sort()).toEqual(['admissionNumber', 'className', 'id', 'name', 'sectionName']);
  });
  it('who holds which security rights', () => {
    expect(by.GATE_GUARD.permissions).toEqual(expect.arrayContaining(['security.pickups.verify', 'security.incidents.report', 'security.visitors.check_out']));
    for (const p of ['security.incidents.assign', 'security.incidents.resolve', 'security.incidents.read', 'security.incidents.read_restricted', 'security.visitors.history', 'security.pickups.read']) expect(by.GATE_GUARD.permissions, `guard:${p}`).not.toContain(p);
    expect(by.GATE_GUARD.permissions.some((p) => /^(students|fees|invoices|payments|portal)\./.test(p))).toBe(false);
    for (const k of ['TEACHER', 'ACCOUNTANT', 'HR_MANAGER', 'BUS_DRIVER', 'PARENT', 'STUDENT', 'HOUSEKEEPING_WORKER']) expect(by[k].permissions.some((p) => p.startsWith('security.')), k).toBe(false);
  });
});
