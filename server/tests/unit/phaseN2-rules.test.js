import { describe, it, expect } from 'vitest';
import { canMoveApp, offerBlocker, onboardingProblem, DEFAULT_ONBOARDING, exitBlockers, canMoveExit, trainingStatus } from '../../src/modules/workforce/rules.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
const by = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, r]));
describe('workforce rules', () => {
  it('application and exit state machines; the offer gate; onboarding and exit blockers', () => {
    for (const [a, b] of [['received', 'screening'], ['screening', 'interview'], ['interview', 'offered'], ['offered', 'hired']]) expect(canMoveApp(a, b), `${a}->${b}`).toBe(true);
    for (const [a, b] of [['received', 'offered'], ['screening', 'hired'], ['interview', 'hired'], ['hired', 'rejected']]) expect(canMoveApp(a, b), `${a}->${b}`).toBe(false);
    expect(offerBlocker([])).toMatch(/interview/); expect(offerBlocker([{ result: 'recommend' }, { result: 'reject' }])).toMatch(/rejecting/); expect(offerBlocker([{ result: 'recommend' }, { result: 'hold' }])).toBeNull();
    const list = DEFAULT_ONBOARDING.map((i) => ({ ...i, required: i.required ?? true, done: true })); expect(onboardingProblem(list)).toBeNull(); expect(onboardingProblem([{ ...list[0], done: false }, ...list.slice(1)])).toMatch(/1 required/);
    expect(exitBlockers({ clearanceItems: [{ cleared: true }] })).toEqual([]); expect(exitBlockers({ clearanceItems: [{ cleared: false }], openLoans: 2, assetsHeld: 1, pendingClaims: 1, pendingFines: 1, openTasks: 3 })).toHaveLength(6);
    for (const [a, b] of [['initiated', 'clearancePending'], ['clearancePending', 'approved'], ['approved', 'completed']]) expect(canMoveExit(a, b)).toBe(true); for (const [a, b] of [['initiated', 'approved'], ['initiated', 'completed'], ['completed', 'cancelled']]) expect(canMoveExit(a, b), `${a}->${b}`).toBe(false);
    const today = new Date('2026-11-04T00:00:00Z'); expect(['2026-11-01', '2026-11-20', '2027-03-01'].map((d) => trainingStatus({ expiresAt: new Date(`${d}T00:00:00Z`) }, today))).toEqual(['expired', 'expiring_soon', 'valid']);
  });
  it('who may do what', () => {
    expect(ROLE_TEMPLATES.filter((r) => r.permissions.includes('staff.exit.approve')).map((r) => r.key).sort()).toEqual(['PRINCIPAL', 'SCHOOL_ADMIN']); expect(by.HR_MANAGER.permissions).not.toContain('staff.exit.approve');
    expect(ROLE_TEMPLATES.filter((r) => r.permissions.includes('recruitment.applications.decide')).map((r) => r.key).sort()).toEqual(['PRINCIPAL', 'SCHOOL_ADMIN']);
    for (const k of ['TEACHER', 'ACCOUNTANT', 'GATE_GUARD', 'HOUSEKEEPING_WORKER', 'PARENT', 'STUDENT']) expect(by[k].permissions.some((p) => /^(recruitment|staff\.exit|staff\.onboarding|training\.(read|manage)$)/.test(p)), k).toBe(false);
    for (const k of ['HOUSEKEEPING_SUPERVISOR', 'TRANSPORT_SUPERVISOR']) expect(by[k].permissions).toEqual(expect.arrayContaining(['performance.reviews.read', 'performance.reviews.create']));
    for (const r of ROLE_TEMPLATES) expect(r.permissions.includes('performance.reviews.read_own'), r.key).toBe(!['PARENT', 'STUDENT'].includes(r.key));
  });
});
