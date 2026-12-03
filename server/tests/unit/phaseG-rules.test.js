import { describe, it, expect, afterEach, vi } from 'vitest';
import crypto from 'node:crypto';
import { splitAmount, installmentsValid, computeInvoiceAmounts, invoiceState, invoiceBalance, validateAllocations, planRefund, refundableRemaining, paymentStatusFor, agingBucket, duesSummary, compareCounters } from '../../src/modules/fees/rules.js';
import { feeScopeFrom, canSeeStudent } from '../../src/modules/fees/access.js';
import { signaturesMatch, parseEvent } from '../../src/modules/payments/provider.js';
import { withIdempotency, requireIdempotencyKey, stableStringify, IdempotencyRecord } from '../../src/shared/database/idempotency.js';
import { structureBody, adjustBody, assignBody, concessionBody } from '../../src/modules/fees/validation.js';
import { manualBody as manual, checkoutBody, refundBody, processBody } from '../../src/modules/payments/validation.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { PERMISSION_SET } from '../../src/shared/permissions/catalogue.js';

afterEach(() => vi.restoreAllMocks());
const d = (s) => new Date(`${s}T00:00:00Z`);
const oid = '64b7f0c2a1b2c3d4e5f60099';
const by = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, r]));

describe('exact money arithmetic', () => {
  it('splitAmount always sums to the original amount, for many awkward inputs', () => {
    for (const amount of [1, 2, 3, 99, 100, 101, 999, 12345, 1_000_001, 7_777_777]) {
      for (const bps of [[10000], [5000, 5000], [3333, 3333, 3334], [2500, 2500, 2500, 2500], [1000, 2000, 3000, 4000], [1, 9999]]) {
        const parts = splitAmount(amount, bps);
        expect(parts.reduce((a, b) => a + b, 0), `${amount} ${bps}`).toBe(amount);
        expect(parts.every((p) => Number.isInteger(p) && p >= 0)).toBe(true);
      }
    }
  });
  it('puts the remainder on the last installment', () => expect(splitAmount(100, [3333, 3333, 3334])).toEqual([33, 33, 34]));
  it('installments must total exactly 100%', () => {
    expect(installmentsValid([{ percentBp: 5000 }, { percentBp: 5000 }])).toBe(true);
    expect(installmentsValid([{ percentBp: 5000 }, { percentBp: 4999 }])).toBe(false);
    expect(installmentsValid([])).toBe(false);
  });
});

describe('invoice amounts with concessions', () => {
  const items = [{ categoryId: 'tut', name: 'Tuition', amountPaise: 1_200_000 }, { categoryId: 'trn', name: 'Transport', amountPaise: 300_000 }];
  const bps = [5000, 5000];
  it('splits each fee across installments', () => {
    const a = computeInvoiceAmounts({ items, bps, index: 0 });
    expect(a).toMatchObject({ subtotalPaise: 750_000, concessionPaise: 0, totalPaise: 750_000 });
    expect(a.lines.map((l) => l.amountPaise)).toEqual([600_000, 150_000]);
  });
  it('percent concession applies only to the matching category', () => {
    const a = computeInvoiceAmounts({ items, bps, index: 0, concessions: [{ type: 'percent', percentBp: 1000, categoryId: 'tut', name: 'Sibling' }] });
    expect(a.concessionPaise).toBe(60_000); expect(a.totalPaise).toBe(690_000);
    expect(computeInvoiceAmounts({ items, bps, index: 0, concessions: [{ type: 'percent', percentBp: 1000, categoryId: null, name: 'All' }] }).concessionPaise).toBe(75_000);
  });
  it('flat concession is spread over installments and the parts add up', () => {
    const c = [{ type: 'flat', flatPaise: 100_001, name: 'Scholarship' }];
    const total = [0, 1].map((i) => computeInvoiceAmounts({ items, bps, index: i, concessions: c }).concessionPaise).reduce((a, b) => a + b, 0);
    expect(total).toBe(100_001);
  });
  it('concessions can never push an invoice below zero', () => {
    const a = computeInvoiceAmounts({ items: [{ categoryId: 'x', name: 'X', amountPaise: 1000 }], bps: [10000], index: 0, concessions: [{ type: 'percent', percentBp: 10000, name: 'Full' }, { type: 'flat', flatPaise: 5000, name: 'More' }] });
    expect(a.totalPaise).toBe(0); expect(a.concessionPaise).toBe(1000);
  });
});

describe('invoice state, allocation and refund rules', () => {
  const today = d('2026-10-15');
  const inv = (o) => ({ status: 'issued', totalPaise: 1000, paidPaise: 0, dueDate: d('2026-11-01'), ...o });
  it('derives paid / partially paid / overdue / void', () => {
    expect(invoiceState(inv({}), today)).toBe('issued');
    expect(invoiceState(inv({ paidPaise: 400 }), today)).toBe('partially_paid');
    expect(invoiceState(inv({ paidPaise: 1000 }), today)).toBe('paid');
    expect(invoiceState(inv({ dueDate: d('2026-10-01') }), today)).toBe('overdue');
    expect(invoiceState(inv({ dueDate: d('2026-10-01'), paidPaise: 1000 }), today)).toBe('paid');
    expect(invoiceState(inv({ status: 'void' }), today)).toBe('void');
    expect(invoiceBalance(inv({ paidPaise: 250 }))).toBe(750);
  });
  it('validates allocations: no over-allocation, no void/unknown/duplicate invoices, no exceeding the payment', () => {
    const invoices = new Map([['a', inv({ totalPaise: 1000, paidPaise: 200 })], ['v', inv({ status: 'void' })]]);
    const ok = (allocs, unalloc = 5000) => validateAllocations(allocs, { unallocatedPaise: unalloc, invoices }).map((p) => p.message);
    expect(ok([{ invoiceId: 'a', amountPaise: 800 }])).toEqual([]);
    expect(ok([{ invoiceId: 'a', amountPaise: 801 }])).toEqual(['Allocation exceeds the invoice balance']);
    expect(ok([{ invoiceId: 'v', amountPaise: 1 }])).toEqual(['Invoice is void']);
    expect(ok([{ invoiceId: 'zz', amountPaise: 1 }])).toEqual(['Invoice not found for this student']);
    expect(ok([{ invoiceId: 'a', amountPaise: 100 }, { invoiceId: 'a', amountPaise: 100 }])).toContain('Duplicate invoice in allocations');
    expect(ok([{ invoiceId: 'a', amountPaise: 800 }], 500)).toContain('Allocations exceed the unallocated payment amount');
  });
  it('refund plan takes the unallocated part first, then newest allocations', () => {
    const allocations = [{ _id: 'old', netPaise: 500, createdAt: d('2026-01-01') }, { _id: 'new', netPaise: 300, createdAt: d('2026-02-01') }];
    expect(planRefund({ amountPaise: 150, unallocatedPaise: 200, allocations })).toEqual({ fromUnallocated: 150, reversals: [] });
    expect(planRefund({ amountPaise: 400, unallocatedPaise: 100, allocations })).toEqual({ fromUnallocated: 100, reversals: [{ allocationId: 'new', amountPaise: 300 }] });
    expect(planRefund({ amountPaise: 700, unallocatedPaise: 0, allocations }).reversals).toEqual([{ allocationId: 'new', amountPaise: 300 }, { allocationId: 'old', amountPaise: 400 }]);
    expect(() => planRefund({ amountPaise: 1000, unallocatedPaise: 0, allocations })).toThrow(/exceeds/);
  });
  it('refundable amount and display status', () => {
    expect(refundableRemaining({ amountPaise: 1000, refundedPaise: 200, refundReservedPaise: 300 })).toBe(500);
    expect(paymentStatusFor({ status: 'captured', amountPaise: 1000, refundedPaise: 0 })).toBe('captured');
    expect(paymentStatusFor({ status: 'captured', amountPaise: 1000, refundedPaise: 400 })).toBe('partially_refunded');
    expect(paymentStatusFor({ status: 'captured', amountPaise: 1000, refundedPaise: 1000 })).toBe('refunded');
    expect(paymentStatusFor({ status: 'failed', amountPaise: 1000, refundedPaise: 0 })).toBe('failed');
  });
});

describe('dues and reconciliation (pure)', () => {
  const today = d('2026-10-15');
  it('ages overdue balances and ignores paid/void invoices', () => {
    expect(['0', '1', '30', '31', '60', '61', '90', '91'].map((n) => agingBucket(Number(n)))).toEqual(['current', '1-30', '1-30', '31-60', '31-60', '61-90', '61-90', '90+']);
    const invoices = [
      { studentId: 's1', status: 'issued', totalPaise: 1000, paidPaise: 0, dueDate: d('2026-11-01') },
      { studentId: 's1', status: 'issued', totalPaise: 2000, paidPaise: 500, dueDate: d('2026-09-01') },
      { studentId: 's2', status: 'issued', totalPaise: 700, paidPaise: 700, dueDate: d('2026-01-01') },
      { studentId: 's2', status: 'void', totalPaise: 900, paidPaise: 0, dueDate: d('2026-01-01') },
    ];
    const r = duesSummary(invoices, today);
    expect(r.totals).toMatchObject({ outstandingPaise: 2500, overduePaise: 1500 });
    expect(r.totals.byBucket).toMatchObject({ current: 1000, '31-60': 1500 });
    expect(r.students).toHaveLength(1); expect(r.students[0]).toMatchObject({ studentId: 's1', outstandingPaise: 2500, overduePaise: 1500, invoices: 2 });
  });
  it('compareCounters reports drift in both directions', () => {
    const ledger = new Map([['a', 500], ['b', 300], ['c', 100]]);
    const counters = new Map([['a', 500], ['b', 250], ['d', 40]]);
    expect(compareCounters(ledger, counters)).toEqual([{ id: 'b', ledgerPaise: 300, counterPaise: 250 }, { id: 'd', ledgerPaise: 0, counterPaise: 40 }, { id: 'c', ledgerPaise: 100, counterPaise: 0 }]);
    expect(compareCounters(new Map(), new Map())).toEqual([]);
  });
});

describe('fee visibility scope', () => {
  const g = (type) => ({ scope: { type } });
  it('school-wide sees all; guardians only their verified children; others nothing', () => {
    expect(feeScopeFrom([g('school')])).toEqual({ mode: 'all' });
    const s = feeScopeFrom([g('linked_children')], ['c1', 'c2']);
    expect(s).toEqual({ mode: 'students', studentIds: ['c1', 'c2'] });
    expect(canSeeStudent(s, 'c1')).toBe(true); expect(canSeeStudent(s, 'zzz')).toBe(false);
    expect(feeScopeFrom([g('linked_children')], []).mode).toBe('none');
    for (const t of ['assigned_classes', 'own_records', 'department']) expect(feeScopeFrom([g(t)], ['c1']).mode).toBe('none');
  });
});

describe('webhook signatures', () => {
  const secret = 'test-webhook-secret-0123456789';
  const sign = (raw, s = secret) => crypto.createHmac('sha256', s).update(raw).digest('hex');
  it('accepts only the exact HMAC of the raw bytes', () => {
    const raw = Buffer.from('{"event":"payment.captured"}');
    expect(signaturesMatch(raw, sign(raw), secret)).toBe(true);
    expect(signaturesMatch(Buffer.from('{"event":"payment.captured" }'), sign(raw), secret)).toBe(false); // one extra space
    expect(signaturesMatch(raw, sign(raw, 'other-secret-other-secret'), secret)).toBe(false);
    for (const bad of [undefined, '', 'abc', sign(raw).slice(0, -1)]) expect(signaturesMatch(raw, bad, secret)).toBe(false);
    expect(signaturesMatch(undefined, sign(raw), secret)).toBe(false);
    expect(signaturesMatch(raw, sign(raw), undefined)).toBe(false);
  });
  it('normalises provider events and ignores unknown ones', () => {
    expect(parseEvent({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1', amount: 5000, currency: 'INR' } } } })).toEqual({ type: 'payment.captured', orderId: 'order_1', providerPaymentId: 'pay_1', amountPaise: 5000, currency: 'INR' });
    expect(parseEvent({ event: 'refund.processed', payload: { refund: { entity: { id: 'rfnd_1', payment_id: 'pay_1', amount: 100 } } } })).toMatchObject({ type: 'refund.processed', refundId: 'rfnd_1' });
    expect(parseEvent({ event: 'order.paid', payload: {} })).toBeNull();
    expect(parseEvent({})).toBeNull(); expect(parseEvent(null)).toBeNull();
  });
});

describe('idempotency', () => {
  function fakeStore() {
    const store = new Map(); const k = (r) => `${r.schoolId}|${r.scope}|${r.key}`;
    vi.spyOn(IdempotencyRecord, 'create').mockImplementation(async (r) => { if (store.has(k(r))) { const e = new Error('dup'); e.code = 11000; throw e; } store.set(k(r), { ...r, status: 'in_progress' }); return r; });
    vi.spyOn(IdempotencyRecord, 'findOne').mockImplementation((r) => ({ lean: async () => store.get(k(r)) ?? null }));
    vi.spyOn(IdempotencyRecord, 'updateOne').mockImplementation(async (f, u) => { Object.assign(store.get(k(f)), u.$set); });
    vi.spyOn(IdempotencyRecord, 'deleteOne').mockImplementation(async (f) => { if (store.get(k(f))?.status === 'in_progress') store.delete(k(f)); });
    return store;
  }
  const args = (payload, key = 'key-12345678') => ({ schoolId: 's1', scope: 'payments.manual', key, payload });
  it('runs once, then replays the stored response for the same key and payload', async () => {
    fakeStore(); const fn = vi.fn(async () => ({ id: 1 }));
    const a = await withIdempotency(args({ amount: 100 }), fn); const b = await withIdempotency(args({ amount: 100 }), fn);
    expect([a.replayed, b.replayed, b.response]).toEqual([false, true, { id: 1 }]); expect(fn).toHaveBeenCalledTimes(1);
  });
  it('treats key order in the payload as irrelevant but rejects a different payload (422)', async () => {
    fakeStore(); const fn = vi.fn(async () => 'ok');
    await withIdempotency(args({ a: 1, b: 2 }), fn);
    expect((await withIdempotency(args({ b: 2, a: 1 }), fn)).replayed).toBe(true);
    await expect(withIdempotency(args({ a: 1, b: 3 }), fn)).rejects.toMatchObject({ status: 422, code: 'IDEMPOTENCY_KEY_REUSED' });
  });
  it('a concurrent duplicate gets 409 while the first is running; a failed run frees the key for retry', async () => {
    fakeStore(); let release; const slow = vi.fn(() => new Promise((r) => { release = r; }));
    const first = withIdempotency(args({ x: 1 }), slow);
    await new Promise((r) => setTimeout(r, 5));
    await expect(withIdempotency(args({ x: 1 }), vi.fn())).rejects.toMatchObject({ status: 409, code: 'REQUEST_IN_PROGRESS' });
    release('done'); await first;
    fakeStore(); const boom = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce('fine');
    await expect(withIdempotency(args({ y: 1 }), boom)).rejects.toThrow('boom');
    expect((await withIdempotency(args({ y: 1 }), boom)).response).toBe('fine');
  });
  it('different schools never share keys; key format is enforced', async () => {
    fakeStore(); const fn = vi.fn(async () => 'x');
    await withIdempotency({ ...args({ p: 1 }), schoolId: 'A' }, fn); await withIdempotency({ ...args({ p: 1 }), schoolId: 'B' }, fn);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(() => requireIdempotencyKey({})).toThrow(); expect(() => requireIdempotencyKey({ 'idempotency-key': 'short' })).toThrow(); expect(() => requireIdempotencyKey({ 'idempotency-key': 'a b c d e f g h' })).toThrow();
    expect(requireIdempotencyKey({ 'idempotency-key': 'abc-12345678' })).toBe('abc-12345678');
    expect(stableStringify({ b: 1, a: { d: 1, c: 2 } })).toBe('{"a":{"c":2,"d":1},"b":1}');
  });
});

describe('request schemas reject client-controlled money fields', () => {
  it('structure installments must sum to 10000bp with increasing dates', () => {
    const base = { academicSessionId: oid, classId: oid, name: 'Class 5', items: [{ categoryId: oid, name: 'Tuition', amountPaise: 1_200_000 }] };
    const inst = (a, b) => [{ label: 'T1', dueDate: '2026-05-01', percentBp: a }, { label: 'T2', dueDate: '2026-09-01', percentBp: b }];
    expect(structureBody.safeParse({ ...base, installments: inst(5000, 5000) }).success).toBe(true);
    expect(structureBody.safeParse({ ...base, installments: inst(5000, 4000) }).success).toBe(false);
    expect(structureBody.safeParse({ ...base, installments: [...inst(5000, 5000)].reverse() }).success).toBe(false);
    expect(structureBody.safeParse({ ...base, items: [{ categoryId: oid, name: 'T', amountPaise: 10.5 }], installments: inst(5000, 5000) }).success).toBe(false);
    expect(structureBody.safeParse({ ...base, items: [{ categoryId: oid, name: 'Tuition', amountPaise: 0 }], installments: inst(5000, 5000) }).success).toBe(false);
  });
  it('manual payment: whole paise only, no status/receipt/school fields, offline methods only', () => {
    const base = { studentId: oid, method: 'cash', amountPaise: 150000 };
    expect(manual.safeParse(base).success).toBe(true);
    for (const extra of [{ amountPaise: 1500.5 }, { amountPaise: 0 }, { amountPaise: -5 }, { method: 'online' }, { status: 'captured' }, { receiptNumber: 'X' }, { schoolId: oid }, { provider: 'razorpay' }, { allocatedPaise: 10 }]) expect(manual.safeParse({ ...base, ...extra }).success, JSON.stringify(extra)).toBe(false);
  });
  it('checkout accepts only invoice ids (+ optional partial amounts); never a total, status or price', () => {
    expect(checkoutBody.safeParse({ studentId: oid, items: [{ invoiceId: oid }, { invoiceId: oid, amountPaise: 500 }] }).success).toBe(true);
    for (const extra of [{ amountPaise: 1 }, { status: 'captured' }, { total: 1 }, { provider: 'mock' }]) expect(checkoutBody.safeParse({ studentId: oid, items: [{ invoiceId: oid }], ...extra }).success).toBe(false);
    expect(checkoutBody.safeParse({ studentId: oid, items: [] }).success).toBe(false);
  });
  it('adjustments, refunds, assignments and concessions', () => {
    expect(adjustBody.safeParse({ amountPaise: -500, reason: 'Waiver approved' }).success).toBe(true);
    expect(adjustBody.safeParse({ amountPaise: 0, reason: 'Waiver approved' }).success).toBe(false);
    expect(adjustBody.safeParse({ amountPaise: 5.5, reason: 'Waiver approved' }).success).toBe(false);
    expect(refundBody.safeParse({ amountPaise: 100, reason: 'Duplicate payment' }).success).toBe(true);
    expect(refundBody.safeParse({ amountPaise: 100, reason: 'x' }).success).toBe(false);
    expect(assignBody.safeParse({ feeStructureId: oid }).success).toBe(false);
    expect(assignBody.safeParse({ feeStructureId: oid, studentIds: [oid], sectionId: oid }).success).toBe(false);
    expect(concessionBody.safeParse({ type: 'percent', studentId: oid, academicSessionId: oid, name: 'Sibling', percentBp: 10001, reason: 'Sibling discount' }).success).toBe(false);
    expect(concessionBody.safeParse({ type: 'flat', studentId: oid, academicSessionId: oid, name: 'Merit', flatPaise: 500000, reason: 'Merit scholarship' }).success).toBe(true);
    expect(processBody.safeParse({ reference: 'UTR123456' }).success).toBe(true);
  });
});

describe('role templates after Phase G', () => {
  it('Accountant records and requests but cannot approve refunds, concessions, void or see exams', () => {
    for (const p of ['payments.record_manual', 'refunds.request', 'refunds.process', 'fees.invoices.adjust', 'fees.concessions.request', 'fees.reports.read']) expect(by.ACCOUNTANT.permissions).toContain(p);
    for (const p of ['refunds.approve', 'fees.concessions.approve', 'fees.invoices.void']) expect(by.ACCOUNTANT.permissions).not.toContain(p);
  });
  it('Principal approves but does not record payments or process refunds', () => {
    expect(by.PRINCIPAL.permissions).toEqual(expect.arrayContaining(['refunds.approve', 'fees.concessions.approve', 'fees.reports.read']));
    for (const p of ['payments.record_manual', 'refunds.process', 'fees.invoices.adjust', 'payments.checkout']) expect(by.PRINCIPAL.permissions).not.toContain(p);
  });
  it('no operational or academic role has any fee or payment permission', () => {
    for (const k of ['TEACHER', 'GATE_GUARD', 'BUS_DRIVER', 'BUS_CONDUCTOR', 'HOUSEKEEPING_WORKER', 'NURSE', 'LIBRARIAN', 'STUDENT', 'PARENT', 'HR_MANAGER']) expect(by[k].permissions.some((p) => /^(fees|payments|refunds)\./.test(p)), k).toBe(false);
  });
  it('every template permission exists in the catalogue', () => {
    for (const r of ROLE_TEMPLATES) for (const p of r.permissions) expect(PERMISSION_SET.has(p), `${r.key}:${p}`).toBe(true);
  });
});
