import { describe, it, expect } from 'vitest';
import { overdueWorkingDays, overdueFine, borrowBlocker, renewBlocker, canMoveFine } from '../../src/modules/library/rules.js';
import * as val from '../../src/modules/library/validation.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
const by = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, r]));
describe('library rules', () => {
  it('late days count only open days; the fine is capped at the replacement price', () => {
    const open = new Set(['2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-09']);
    expect([overdueWorkingDays('2026-11-02', '2026-11-02', open), overdueWorkingDays('2026-11-02', '2026-11-05', open), overdueWorkingDays('2026-11-02', '2026-11-09', open)]).toEqual([0, 3, 6]);
    expect([overdueFine(6, 100, undefined), overdueFine(6, 100, 400), overdueFine(0, 100, 400)]).toEqual([600, 400, 0]);
  });
  it('borrowing and renewal blockers; fine transitions', () => {
    const s = { maxLoansStudent: 2, blockOnPendingFines: true };
    expect(borrowBlocker({ openLoans: 1, overdueLoans: 0, pendingFines: 0 }, 'student', s)).toBeNull(); expect(borrowBlocker({ openLoans: 2, overdueLoans: 0, pendingFines: 0 }, 'student', s).code).toBe('LOAN_LIMIT');
    expect(borrowBlocker({ openLoans: 1, overdueLoans: 1, pendingFines: 0 }, 'student', s).code).toBe('HAS_OVERDUE'); expect(borrowBlocker({ openLoans: 0, overdueLoans: 0, pendingFines: 1 }, 'student', s).code).toBe('PENDING_FINES');
    const now = new Date('2026-11-04T00:00:00Z'); const loan = (o) => ({ status: 'issued', dueAt: new Date('2026-11-10T00:00:00Z'), renewals: 0, ...o });
    expect(renewBlocker(loan(), now, {})).toBeNull(); expect(renewBlocker(loan({ renewals: 2 }), now, {}).code).toBe('RENEWAL_LIMIT'); expect(renewBlocker(loan({ dueAt: new Date('2026-11-01T00:00:00Z') }), now, {}).code).toBe('ALREADY_OVERDUE');
    expect([canMoveFine('pending', 'paid'), canMoveFine('pending', 'waived'), canMoveFine('paid', 'waived')]).toEqual([true, true, false]);
  });
  it('schemas and rights: borrower must match type; damaged returns need a charge; only leadership waives fines', () => {
    const oid = '64b7f0c2a1b2c3d4e5f60099';
    expect(val.issueBody.safeParse({ accessionNumber: 'ACC1', borrowerType: 'student', studentId: oid }).success).toBe(true); expect(val.issueBody.safeParse({ accessionNumber: 'ACC1', borrowerType: 'student', staffId: oid }).success).toBe(false); expect(val.returnBody.safeParse({ condition: 'damaged' }).success).toBe(false);
    expect(by.LIBRARIAN.permissions).not.toContain('library.fines.waive'); expect(by.LIBRARIAN.permissions).not.toContain('students.read');
    expect(ROLE_TEMPLATES.filter((r) => r.permissions.includes('library.fines.waive')).map((r) => r.key).sort()).toEqual(['PRINCIPAL', 'SCHOOL_ADMIN']);
    for (const k of ['TEACHER', 'ACCOUNTANT', 'GATE_GUARD', 'PARENT', 'STUDENT']) expect(by[k].permissions.some((p) => p.startsWith('library.')), k).toBe(false);
  });
});
