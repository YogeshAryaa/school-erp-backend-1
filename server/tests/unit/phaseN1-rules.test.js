import { describe, it, expect } from 'vitest';
import { prorate, percentOf, computePay, PLAN_PROBLEMS, sumRecords, canMoveRun, approverAllowed, periodBounds } from '../../src/modules/payroll/rules.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
const by = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, r]));
const plan = { components: [{ code: 'BASIC', name: 'Basic', type: 'earning', calc: 'basic' }, { code: 'HRA', name: 'HRA', type: 'earning', calc: 'percent_of_basic', percentBp: 4000 }, { code: 'ALLOW', name: 'Allowance', type: 'earning', calc: 'fixed', amountMinor: 100000 }, { code: 'PF', name: 'Provident fund', type: 'deduction', calc: 'percent_of_basic', percentBp: 1200 }, { code: 'PT', name: 'Professional tax', type: 'deduction', calc: 'fixed', amountMinor: 20000 }], overtimeRateMinorPerHour: 20000 };
describe('pay maths (integer paise, no floating point)', () => {
  it('proration and percentages round half-up on integers', () => {
    expect([prorate(3000000, 2, 2), prorate(3000000, 1, 2), prorate(100, 1, 3), prorate(101, 1, 3), prorate(5, 1, 2)]).toEqual([3000000, 1500000, 33, 34, 3]);
    expect([percentOf(3000000, 4000), percentOf(3000000, 1200), percentOf(1, 5000), percentOf(3, 5000)]).toEqual([1200000, 360000, 1, 2]);
  });
  it('a full month adds up exactly; unpaid days prorate earnings and percentage deductions but not fixed ones', () => {
    const r = computePay({ baseMinor: 3000000, plan, workingDays: 26 });
    expect(r.earnings.map((e) => e.amountMinor)).toEqual([3000000, 1200000, 100000]); expect(r.deductions.map((d) => d.amountMinor)).toEqual([360000, 20000]); expect(r.netMinor).toBe(r.grossMinor - r.deductionsMinor);
    const u = computePay({ baseMinor: 2600000, plan, workingDays: 26, unpaidHalfDays: 4 }); expect(u.earnings[0].amountMinor).toBe(prorate(2600000, 48, 52)); expect(u.deductions[0].amountMinor).toBe(percentOf(u.earnings[0].amountMinor, 1200)); expect(u.deductions[1].amountMinor).toBe(20000);
    expect(computePay({ baseMinor: 2600000, plan, workingDays: 26, unpaidHalfDays: 1000 }).earnings.map((e) => e.amountMinor)).toEqual([0, 0, 0]); expect(computePay({ baseMinor: 2600000, plan, workingDays: 0 }).earnings[0].amountMinor).toBe(2600000);
  });
  it('overtime only when enabled; adjustments added after proration', () => {
    const base = { baseMinor: 2600000, plan, workingDays: 26, overtimeMinutes: 90 };
    expect(computePay(base).earnings.some((e) => e.code === 'OT')).toBe(false); expect(computePay({ ...base, overtimeEnabled: true }).earnings.find((e) => e.code === 'OT').amountMinor).toBe(30000);
    const adj = computePay({ baseMinor: 2600000, plan, workingDays: 26, adjustments: [{ type: 'earning', label: 'Bonus', amountMinor: 50000 }, { type: 'deduction', label: 'Advance', amountMinor: 10000 }] }); expect(adj.earnings.at(-1).amountMinor).toBe(50000); expect(adj.deductions.at(-1).amountMinor).toBe(10000);
  });
  it('plan validation, totals, run state machine, approval separation', () => {
    expect(PLAN_PROBLEMS(plan.components)).toEqual([]); expect(PLAN_PROBLEMS(plan.components.slice(1))).toHaveLength(1);
    expect(sumRecords([{ grossMinor: 10, deductionsMinor: 2, netMinor: 8 }, { grossMinor: 5, deductionsMinor: 1, netMinor: 4 }])).toEqual({ staffCount: 2, grossMinor: 15, deductionsMinor: 3, netMinor: 12 });
    for (const [a, b] of [['draft', 'calculated'], ['calculated', 'underReview'], ['underReview', 'approved'], ['approved', 'paid'], ['approved', 'cancelled']]) expect(canMoveRun(a, b), `${a}->${b}`).toBe(true);
    for (const [a, b] of [['draft', 'approved'], ['calculated', 'approved'], ['calculated', 'paid'], ['paid', 'cancelled'], ['paid', 'calculated'], ['underReview', 'paid']]) expect(canMoveRun(a, b), `${a}->${b}`).toBe(false);
    expect([approverAllowed({ preparedBy: 'a', actorId: 'a', approvalRequired: true }), approverAllowed({ preparedBy: 'a', actorId: 'b', approvalRequired: true }), approverAllowed({ preparedBy: 'a', actorId: 'a', approvalRequired: false })]).toEqual([false, true, true]);
    expect(periodBounds('2026-02')).toEqual({ from: new Date('2026-02-01T00:00:00Z'), to: new Date('2026-02-28T00:00:00Z') });
  });
  it('who may see and do what with pay', () => {
    expect(ROLE_TEMPLATES.filter((r) => r.permissions.includes('payroll.run.approve')).map((r) => r.key)).toEqual(['PRINCIPAL']);
    for (const p of ['payroll.records.read', 'payroll.salary_plans.manage', 'payroll.payslips.read', 'payroll.run.approve']) expect(by.SCHOOL_ADMIN.permissions, `admin:${p}`).not.toContain(p);
    for (const p of ['payroll.records.read', 'payroll.salary_plans.read']) expect(by.PRINCIPAL.permissions, `principal:${p}`).not.toContain(p);
    for (const p of ['payroll.run.approve', 'payroll.run.create', 'payroll.salary_plans.manage']) expect(by.ACCOUNTANT.permissions, `accountant:${p}`).not.toContain(p);
    for (const p of ['payroll.run.approve', 'payroll.run.mark_paid']) expect(by.HR_MANAGER.permissions, `hr:${p}`).not.toContain(p);
    for (const r of ROLE_TEMPLATES) { expect(r.permissions.includes('payroll.payslips.read_own'), r.key).toBe(!['PARENT', 'STUDENT'].includes(r.key)); if (!['HR_MANAGER', 'ACCOUNTANT', 'PRINCIPAL', 'SCHOOL_ADMIN'].includes(r.key)) expect(r.permissions.some((p) => /^payroll\.(records|run|salary_plans)/.test(p)), r.key).toBe(false); }
  });
});
