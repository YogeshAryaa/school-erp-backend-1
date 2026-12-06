import { describe, it, expect } from 'vitest';
import { stockDelta, wouldGoNegative, needsVerification, canMoveOrder, checkOutcome, canReviewAs, buildOrderFilter } from '../../src/modules/facilities/rules.js';
import * as val from '../../src/modules/facilities/validation.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
const by = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, r]));
const oid = '64b7f0c2a1b2c3d4e5f60099';
describe('facilities rules', () => {
  it('stock arithmetic and the negative-stock guard', () => {
    expect(['receive', 'return', 'adjust_up'].map((t) => stockDelta(t, 5))).toEqual([5, 5, 5]); expect(['issue', 'adjust_down', 'write_off'].map((t) => stockDelta(t, 5))).toEqual([-5, -5, -5]);
    expect([wouldGoNegative(5, 'issue', 5), wouldGoNegative(5, 'issue', 6), wouldGoNegative(0, 'receive', 1)]).toEqual([false, true, false]);
  });
  it('verification policy, work-order state machine, canteen outcome rules', () => {
    expect([needsVerification({ priority: 'normal' }), needsVerification({ priority: 'high' }), needsVerification({ priority: 'low', safetyCritical: true })]).toEqual([false, true, true]);
    for (const [a, b] of [['reported', 'triaged'], ['triaged', 'assigned'], ['assigned', 'inProgress'], ['inProgress', 'completed'], ['completed', 'verified'], ['completed', 'inProgress']]) expect(canMoveOrder(a, b), `${a}->${b}`).toBe(true);
    for (const [a, b] of [['reported', 'assigned'], ['reported', 'completed'], ['assigned', 'completed'], ['verified', 'inProgress'], ['completed', 'cancelled']]) expect(canMoveOrder(a, b), `${a}->${b}`).toBe(false);
    expect([checkOutcome([{ ok: true }]), checkOutcome([{ ok: true }, { ok: false }])]).toEqual(['submitted', 'failed']); expect([canReviewAs(true, 'passed'), canReviewAs(true, 'correctiveActionRequired'), canReviewAs(false, 'passed')]).toEqual([false, true, true]);
  });
  it('work-order visibility', () => {
    expect(buildOrderFilter([{ scope: { type: 'school' } }], {})).toEqual({ mode: 'all' });
    expect(buildOrderFilter([{ scope: { type: 'assigned_classes' } }], { userId: 'u', meId: 's' }).filter.$or).toEqual([{ reportedBy: 'u' }, { assignedTechnicianId: 's' }]);
    expect(buildOrderFilter([{ scope: { type: 'assigned_records' } }], { userId: 'u', meId: 's', reportIds: ['t1'] }).filter.$or).toContainEqual({ assignedTechnicianId: null, status: { $in: ['reported', 'triaged'] } });
  });
  it('request schemas: no opening stock field, adjustments need reasons, reporters cannot set critical', () => {
    expect(val.itemBody.safeParse({ itemCode: 'PEN', name: 'Pen', unit: 'pcs', stock: 500 }).success).toBe(false);
    expect(val.txnBody.safeParse({ itemId: oid, transactionType: 'adjust_down', quantity: 1 }).success).toBe(false); expect(val.txnBody.safeParse({ itemId: oid, transactionType: 'issue', quantity: 1 }).success).toBe(true);
    expect(val.orderBody.safeParse({ title: 'Fire!', priority: 'critical' }).success).toBe(false);
  });
  it('who holds which rights', () => {
    expect(ROLE_TEMPLATES.filter((r) => r.permissions.includes('inventory.transactions.adjust')).map((r) => r.key).sort()).toEqual(['INVENTORY_OFFICER', 'SCHOOL_ADMIN']);
    for (const k of ['TEACHER', 'GATE_GUARD', 'HOUSEKEEPING_WORKER', 'BUS_DRIVER']) { expect(by[k].permissions, k).toContain('maintenance.work_orders.create'); for (const p of ['maintenance.work_orders.triage', 'maintenance.work_orders.assign', 'maintenance.work_orders.verify', 'inventory.transactions.create', 'assets.create']) expect(by[k].permissions, `${k}:${p}`).not.toContain(p); }
    for (const p of ['maintenance.work_orders.verify', 'maintenance.work_orders.assign', 'inventory.transactions.create']) expect(by.MAINTENANCE_TECHNICIAN.permissions).not.toContain(p);
    expect(by.CANTEEN_SUPERVISOR.permissions).not.toContain('canteen.checks.review'); expect(by.PRINCIPAL.permissions).toContain('canteen.checks.review');
  });
});
