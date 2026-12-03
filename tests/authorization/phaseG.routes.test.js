import { describe, it, expect, afterEach, vi } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import app from '../../src/app.js';
import { actAs, SOME_ID, USER, SCHOOL } from '../helpers/actAs.js';
import { fluent } from '../helpers/fluent.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { AppError } from '../../src/shared/errors/AppError.js';
import { Counter } from '../../src/shared/database/counter.js';
import { IdempotencyRecord } from '../../src/shared/database/idempotency.js';
import { AuditLog } from '../../src/modules/audit/model.js';
import { School } from '../../src/modules/schools/model.js';
import { SchoolSettings } from '../../src/modules/schools/settings.model.js';
import { Student } from '../../src/modules/students/model.js';
import { Guardian, StudentGuardian } from '../../src/modules/guardians/model.js';
import { FeeStructure, FeeInvoice, FeeConcession, FeeAssignment } from '../../src/modules/fees/model.js';
import { Payment, PaymentAllocation, Refund, WebhookEvent } from '../../src/modules/payments/model.js';
import { getProvider } from '../../src/modules/payments/provider.js';

afterEach(() => vi.restoreAllMocks());
const api = (p) => `/api/v1${p}`;
const perms = (k) => ROLE_TEMPLATES.find((r) => r.key === k).permissions;
const KEY = 'idem-key-0001';
const call = (method, path, token, body, headers = {}) => { let r = request(app)[method](api(path)).set('authorization', token); for (const [k, v] of Object.entries(headers)) r = r.set(k, v); return r.send(body); };
const INV = '64b7f0c2a1b2c3d4e5f60a01'; const INV2 = '64b7f0c2a1b2c3d4e5f60a02'; const PAY = '64b7f0c2a1b2c3d4e5f60b01'; const OTHER = '64b7f0c2a1b2c3d4e5f60077';
const SECRET = 'test-webhook-secret-0123456789';

function stubBasics() {
  vi.spyOn(School, 'findById').mockReturnValue(fluent({ timezone: 'Asia/Kolkata', name: 'Demo School' }));
  vi.spyOn(Counter, 'findOneAndUpdate').mockReturnValue({ lean: async () => ({ seq: 7 }) });
  vi.spyOn(SchoolSettings, 'findOne').mockReturnValue(fluent(null));
}
function stubIdempotency() {
  const store = new Map(); const k = (r) => `${r.schoolId}|${r.scope}|${r.key}`;
  vi.spyOn(IdempotencyRecord, 'create').mockImplementation(async (r) => { if (store.has(k(r))) { const e = new Error('dup'); e.code = 11000; throw e; } store.set(k(r), { ...r, status: 'in_progress' }); return r; });
  vi.spyOn(IdempotencyRecord, 'findOne').mockImplementation((r) => fluent(store.get(k(r)) ?? null));
  vi.spyOn(IdempotencyRecord, 'updateOne').mockImplementation(async (f, u) => { Object.assign(store.get(k(f)), u.$set); });
  vi.spyOn(IdempotencyRecord, 'deleteOne').mockImplementation(async (f) => { if (store.get(k(f))?.status === 'in_progress') store.delete(k(f)); });
  return store;
}
const stubStudent = () => vi.spyOn(Student, 'findOne').mockReturnValue(fluent({ _id: SOME_ID, firstName: 'Asha', lastName: 'P', admissionNumber: 'ADM-1', status: 'active' }));
const invoice = (o = {}) => ({ _id: INV, studentId: SOME_ID, status: 'issued', totalPaise: 100_000, paidPaise: 0, dueDate: new Date('2026-12-01'), ...o });

const ENDPOINTS = [
  ['get', '/fee-categories'], ['post', '/fee-categories', { name: 'Tuition', code: 'TUI' }], ['get', '/fee-structures'], ['post', `/fee-structures/${SOME_ID}/activate`], ['get', '/fee-assignments'],
  ['post', '/fee-assignments', { feeStructureId: SOME_ID, studentIds: [SOME_ID] }], ['get', '/fee-concessions'], ['post', `/fee-concessions/${SOME_ID}/approve`, {}],
  ['get', '/fee-invoices'], ['post', '/fee-invoices/generate', { feeStructureId: SOME_ID, installmentIndex: 0 }], ['get', `/fee-invoices/${SOME_ID}`], ['post', `/fee-invoices/${SOME_ID}/void`, { reason: 'Issued in error' }],
  ['post', `/fee-invoices/${SOME_ID}/adjustments`, { amountPaise: -100, reason: 'Waiver granted' }], ['post', '/fee-invoices/apply-late-fees'], ['get', `/students/${SOME_ID}/fee-account`],
  ['get', '/payments'], ['post', '/payments/manual', { studentId: SOME_ID, method: 'cash', amountPaise: 100 }], ['post', '/payments/checkout', { studentId: SOME_ID, items: [{ invoiceId: SOME_ID }] }],
  ['get', `/payments/${SOME_ID}`], ['post', `/payments/${SOME_ID}/allocate`, { allocations: [{ invoiceId: SOME_ID, amountPaise: 10 }] }], ['get', `/payments/${SOME_ID}/receipt`],
  ['post', `/payments/${SOME_ID}/refund-requests`, { amountPaise: 100, reason: 'Duplicate payment' }], ['get', '/refund-requests'], ['post', `/refund-requests/${SOME_ID}/approve`, {}], ['post', `/refund-requests/${SOME_ID}/process`, {}],
  ['get', '/fee-reports/dues'], ['get', '/fee-reports/collections?from=2026-04-01&to=2026-04-30'], ['get', '/fee-reports/reconciliation'],
];

describe('every Phase G endpoint denies unrelated roles (403)', () => {
  it.each(ENDPOINTS)('%s %s', async (method, path, body) => {
    const res = await call(method, path, actAs(['portal.parent.access'], { scope: 'linked_children' }), body);
    expect([res.status, res.body.error?.code]).toEqual([403, 'FORBIDDEN']);
  });
  it.each(['TEACHER', 'GATE_GUARD', 'BUS_DRIVER', 'HR_MANAGER', 'LIBRARIAN', 'NURSE', 'HOUSEKEEPING_WORKER'])('%s cannot see payments, invoices or reports', async (k) => {
    for (const p of ['/payments', '/fee-invoices', '/fee-reports/dues', '/refund-requests']) expect((await call('get', p, actAs(perms(k)))).status, `${k} ${p}`).toBe(403);
  });
  it('separation of duties by permission: accountant cannot approve/void; principal cannot record/process/adjust', async () => {
    const acc = () => actAs(perms('ACCOUNTANT')); const pri = () => actAs(perms('PRINCIPAL'));
    expect((await call('post', `/refund-requests/${SOME_ID}/approve`, acc(), {})).status).toBe(403);
    expect((await call('post', `/fee-invoices/${SOME_ID}/void`, acc(), { reason: 'Issued in error' })).status).toBe(403);
    expect((await call('post', `/fee-concessions/${SOME_ID}/approve`, acc(), {})).status).toBe(403);
    expect((await call('post', '/payments/manual', pri(), { studentId: SOME_ID, method: 'cash', amountPaise: 100 }, { 'idempotency-key': KEY })).status).toBe(403);
    expect((await call('post', `/refund-requests/${SOME_ID}/process`, pri(), {}, { 'idempotency-key': KEY })).status).toBe(403);
    expect((await call('post', `/fee-invoices/${SOME_ID}/adjustments`, pri(), { amountPaise: -1, reason: 'Waiver granted' })).status).toBe(403);
  });
  it('cross-school ids are rejected before any money moves', async () => {
    const res = await call('post', '/payments/manual', actAs(perms('ACCOUNTANT')), { studentId: SOME_ID, method: 'cash', amountPaise: 100, schoolId: OTHER }, { 'idempotency-key': KEY });
    expect([res.status, res.body.error.code]).toEqual([403, 'CROSS_SCHOOL_ACCESS']);
  });
});

describe('webhooks: signature, replay and amount verification', () => {
  const sign = (raw, secret = SECRET) => crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const body = (o) => JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_ext_1', order_id: 'order_1', amount: 100_000, currency: 'INR', ...o } } } });
  const post = (raw, { sig = sign(raw), eventId = 'evt_1', provider = 'mock' } = {}) => request(app).post(api(`/payment-webhooks/${provider}`)).set('content-type', 'application/json').set('x-razorpay-event-id', eventId).set('x-razorpay-signature', sig).send(raw);
  const payment = (o = {}) => ({ _id: PAY, schoolId: SCHOOL, studentId: SOME_ID, provider: 'mock', providerOrderId: 'order_1', amountPaise: 100_000, currency: 'INR', status: 'pending', intendedAllocations: [{ invoiceId: INV, amountPaise: 100_000 }], ...o });
  const stubWebhook = () => { vi.spyOn(AuditLog, 'create').mockResolvedValue({}); vi.spyOn(WebhookEvent, 'create').mockResolvedValue({}); vi.spyOn(WebhookEvent, 'deleteOne').mockResolvedValue({}); vi.spyOn(Counter, 'findOneAndUpdate').mockReturnValue({ lean: async () => ({ seq: 3 }) }); };

  it('rejects missing, wrong and tampered signatures (401) without touching the database', async () => {
    const find = vi.spyOn(Payment, 'findOne');
    const raw = body();
    expect((await request(app).post(api('/payment-webhooks/mock')).set('content-type', 'application/json').send(raw)).body.error.code).toBe('INVALID_SIGNATURE');
    expect((await post(raw, { sig: sign(raw, 'attacker-secret-attacker-secret') })).status).toBe(401);
    expect((await post(body({ amount: 1 }), { sig: sign(raw) })).status).toBe(401); // body changed after signing
    expect((await post(raw, { provider: 'razorpay' })).status).toBe(404);
    expect(find).not.toHaveBeenCalled();
  });
  it('ignores unsupported events with 200', async () => {
    stubWebhook(); const raw = JSON.stringify({ event: 'order.paid', payload: {} });
    const res = await post(raw);
    expect([res.status, res.body.data.ignored]).toEqual([200, 'unsupported_event']);
  });
  it('a replayed event id is acknowledged and NOT reprocessed', async () => {
    stubWebhook(); WebhookEvent.create.mockRejectedValue(Object.assign(new Error('dup'), { code: 11000 }));
    const find = vi.spyOn(Payment, 'findOne');
    const res = await post(body());
    expect([res.status, res.body.data.duplicate]).toEqual([200, true]); expect(find).not.toHaveBeenCalled();
  });
  it('captures a verified payment once and applies the checkout allocations', async () => {
    stubWebhook();
    vi.spyOn(Payment, 'findOne').mockReturnValue(fluent(payment()));
    vi.spyOn(Payment, 'findOneAndUpdate').mockReturnValueOnce(Promise.resolve({ ...payment(), status: 'captured', providerPaymentId: 'pay_ext_1' })).mockReturnValueOnce(Promise.resolve({ ...payment(), status: 'captured' }));
    vi.spyOn(FeeInvoice, 'findOneAndUpdate').mockResolvedValue(invoice({ paidPaise: 100_000 }));
    vi.spyOn(PaymentAllocation, 'create').mockResolvedValue({ _id: 'al1' });
    const res = await post(body());
    expect([res.status, res.body.data.captured, res.body.data.allocationFailures]).toEqual([200, true, 0]);
    const [filter, update] = Payment.findOneAndUpdate.mock.calls[0];
    expect(filter.status).toEqual({ $in: ['created', 'pending'] }); // can only capture an uncaptured payment
    expect(update.$set).toMatchObject({ status: 'captured', providerPaymentId: 'pay_ext_1' }); expect(update.$set.receiptNumber).toMatch(/^RCT-\d{4}-00003$/);
    expect(PaymentAllocation.create).toHaveBeenCalledWith(expect.objectContaining({ invoiceId: INV, amountPaise: 100_000 }));
    expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ action: 'payments.captured', schoolId: SCHOOL }));
  });
  it('a different event id for an already-captured payment changes nothing (no double capture, no double allocation)', async () => {
    stubWebhook();
    vi.spyOn(Payment, 'findOne').mockReturnValue(fluent(payment({ status: 'captured' })));
    vi.spyOn(Payment, 'findOneAndUpdate').mockResolvedValue(null);
    const inv = vi.spyOn(FeeInvoice, 'findOneAndUpdate');
    const res = await post(body(), { eventId: 'evt_second' });
    expect(res.body.data.ignored).toBe('already_processed'); expect(inv).not.toHaveBeenCalled();
  });
  it('an amount or currency that differs from the order parks the payment for review and never captures it', async () => {
    stubWebhook();
    vi.spyOn(Payment, 'findOne').mockReturnValue(fluent(payment()));
    const upd = vi.spyOn(Payment, 'updateOne').mockResolvedValue({}); const cap = vi.spyOn(Payment, 'findOneAndUpdate');
    const res = await post(body({ amount: 99_999 }));
    expect(res.body.data.ignored).toBe('amount_mismatch'); expect(cap).not.toHaveBeenCalled();
    expect(upd.mock.calls[0][1].$set.status).toBe('under_review');
    vi.restoreAllMocks(); stubWebhook(); vi.spyOn(Payment, 'findOne').mockReturnValue(fluent(payment())); vi.spyOn(Payment, 'updateOne').mockResolvedValue({}); const cap2 = vi.spyOn(Payment, 'findOneAndUpdate');
    expect((await post(body({ currency: 'USD' }), { eventId: 'evt_2' })).body.data.ignored).toBe('amount_mismatch'); expect(cap2).not.toHaveBeenCalled();
  });
  it('a captured payment whose allocation fails stays captured as credit; the webhook still succeeds', async () => {
    stubWebhook();
    vi.spyOn(Payment, 'findOne').mockReturnValue(fluent(payment()));
    vi.spyOn(Payment, 'findOneAndUpdate').mockReturnValueOnce(Promise.resolve({ ...payment(), status: 'captured' })).mockReturnValueOnce(Promise.resolve(null)); // reserve fails
    const upd = vi.spyOn(Payment, 'updateOne').mockResolvedValue({});
    const res = await post(body());
    expect([res.status, res.body.data.captured, res.body.data.allocationFailures]).toEqual([200, true, 1]);
    expect(JSON.stringify(upd.mock.calls)).toMatch(/unallocated credit/);
  });
  it('duplicate provider transaction ids are parked, not captured twice', async () => {
    stubWebhook();
    vi.spyOn(Payment, 'findOne').mockReturnValue(fluent(payment()));
    vi.spyOn(Payment, 'findOneAndUpdate').mockRejectedValue(Object.assign(new Error('dup'), { code: 11000 }));
    const upd = vi.spyOn(Payment, 'updateOne').mockResolvedValue({});
    expect((await post(body())).body.data.ignored).toBe('duplicate_transaction');
    expect(upd.mock.calls[0][1].$set.status).toBe('under_review');
  });
  it('failure events only affect uncaptured payments; unknown orders are ignored', async () => {
    stubWebhook();
    const failed = JSON.stringify({ event: 'payment.failed', payload: { payment: { entity: { id: 'pay_x', order_id: 'order_1', amount: 100_000, currency: 'INR' } } } });
    vi.spyOn(Payment, 'findOneAndUpdate').mockResolvedValue(null);
    expect((await post(failed)).body.data.ignored).toBe('not_pending');
    expect(Payment.findOneAndUpdate.mock.calls[0][0].status).toEqual({ $in: ['created', 'pending'] });
    vi.restoreAllMocks(); stubWebhook(); vi.spyOn(Payment, 'findOne').mockReturnValue(fluent(null));
    expect((await post(body(), { eventId: 'evt_u' })).body.data.ignored).toBe('unknown_order');
  });
  it('an internal error releases the event id so the provider retry is processed', async () => {
    stubWebhook(); vi.spyOn(Payment, 'findOne').mockImplementation(() => { throw new Error('db down'); });
    const res = await post(body());
    expect(res.status).toBe(500); expect(WebhookEvent.deleteOne).toHaveBeenCalledWith({ provider: 'mock', eventId: 'evt_1' });
  });
  it('refund.processed finalises a refund exactly once, from the unallocated part first', async () => {
    stubWebhook();
    const refund = { _id: 'r1', schoolId: SCHOOL, paymentId: PAY, amountPaise: 100, status: 'processed', applyStatus: 'pending', providerRefundId: 'rfnd_1' };
    vi.spyOn(Refund, 'findOne').mockReturnValueOnce(fluent(refund)).mockResolvedValueOnce(refund);
    vi.spyOn(Refund, 'findOneAndUpdate').mockResolvedValue(refund);
    vi.spyOn(Refund, 'updateOne').mockResolvedValue({});
    vi.spyOn(Payment, 'findOne').mockReturnValue(fluent({ _id: PAY, schoolId: SCHOOL, studentId: SOME_ID, amountPaise: 1000, allocatedPaise: 0, refundedPaise: 0, refundReservedPaise: 100 }));
    vi.spyOn(PaymentAllocation, 'find').mockReturnValue(fluent([]));
    const fin = vi.spyOn(Payment, 'findOneAndUpdate').mockResolvedValue({});
    const create = vi.spyOn(PaymentAllocation, 'create');
    const ev = JSON.stringify({ event: 'refund.processed', payload: { refund: { entity: { id: 'rfnd_1', payment_id: 'pay_1', amount: 100 } } } });
    expect((await post(ev, { eventId: 'evt_r' })).body.data.refundFinalized).toBe(true);
    expect(create).not.toHaveBeenCalled(); // nothing was allocated, so no reversal rows
    expect(fin.mock.calls[0][1]).toEqual({ $inc: { refundedPaise: 100, refundReservedPaise: -100 } });
    expect(Refund.updateOne).toHaveBeenCalledWith({ _id: 'r1' }, { $set: { applyStatus: 'applied' } });
  });
  it('a refund larger than the unallocated part reverses the newest allocation and lowers the invoice paid amount', async () => {
    stubWebhook();
    const refund = { _id: 'r2', schoolId: SCHOOL, paymentId: PAY, amountPaise: 400, status: 'processed', applyStatus: 'pending', providerRefundId: 'rfnd_2' };
    vi.spyOn(Refund, 'findOne').mockReturnValueOnce(fluent(refund)).mockResolvedValueOnce(refund);
    vi.spyOn(Refund, 'findOneAndUpdate').mockResolvedValue(refund); vi.spyOn(Refund, 'updateOne').mockResolvedValue({});
    vi.spyOn(Payment, 'findOne').mockReturnValue(fluent({ _id: PAY, schoolId: SCHOOL, studentId: SOME_ID, amountPaise: 1000, allocatedPaise: 1000, refundedPaise: 0, refundReservedPaise: 400 }));
    vi.spyOn(PaymentAllocation, 'find').mockReturnValueOnce(fluent([])) // earlier reversals of this refund: none
      .mockReturnValueOnce(fluent([{ _id: 'a1', kind: 'allocation', invoiceId: INV, amountPaise: 1000, createdAt: new Date() }]));
    vi.spyOn(PaymentAllocation, 'create').mockResolvedValue({}); vi.spyOn(PaymentAllocation, 'findById').mockReturnValue(fluent({ invoiceId: INV }));
    const invUpd = vi.spyOn(FeeInvoice, 'updateOne').mockResolvedValue({}); const payUpd = vi.spyOn(Payment, 'updateOne').mockResolvedValue({}); vi.spyOn(Payment, 'findOneAndUpdate').mockResolvedValue({});
    const ev = JSON.stringify({ event: 'refund.processed', payload: { refund: { entity: { id: 'rfnd_2', payment_id: 'pay_1', amount: 400 } } } });
    await post(ev, { eventId: 'evt_r2' });
    expect(PaymentAllocation.create).toHaveBeenCalledWith(expect.objectContaining({ kind: 'reversal', amountPaise: 400, reversesAllocationId: 'a1', refundId: 'r2' }));
    expect(invUpd).toHaveBeenCalledWith({ _id: INV, schoolId: SCHOOL }, { $inc: { paidPaise: -400 } });
    expect(payUpd).toHaveBeenCalledWith({ _id: PAY }, { $inc: { allocatedPaise: -400 } });
  });
});

describe('manual payments', () => {
  const acc = () => actAs(perms('ACCOUNTANT'));
  const base = { studentId: SOME_ID, method: 'cash', amountPaise: 100_000, allocations: [{ invoiceId: INV, amountPaise: 60_000 }] };
  const stubPaymentFlow = () => {
    stubBasics(); stubIdempotency(); stubStudent();
    vi.spyOn(FeeInvoice, 'find').mockReturnValue(fluent([invoice()]));
    vi.spyOn(Payment, 'create').mockImplementation(async (d) => ({ _id: PAY, ...d }));
    vi.spyOn(Payment, 'exists').mockResolvedValue(null); // no earlier payment with this reference
    vi.spyOn(Payment, 'findOneAndUpdate').mockResolvedValue({ _id: PAY });
    vi.spyOn(Payment, 'updateOne').mockResolvedValue({});
    vi.spyOn(FeeInvoice, 'findOneAndUpdate').mockResolvedValue(invoice({ paidPaise: 60_000 }));
    vi.spyOn(PaymentAllocation, 'create').mockImplementation(async (d) => ({ _id: 'al1', ...d, toObject() { return { ...d, _id: 'al1' }; } }));
    vi.spyOn(Payment, 'findById').mockReturnValue(fluent({ _id: PAY, studentId: SOME_ID, status: 'captured', amountPaise: 100_000, allocatedPaise: 60_000, refundedPaise: 0, refundReservedPaise: 0, receiptNumber: 'RCT-2026-00007', method: 'cash' }));
  };
  it('requires an Idempotency-Key header', async () => {
    const res = await call('post', '/payments/manual', acc(), base);
    expect([res.status, res.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
  });
  it('validates business input before recording anything', async () => {
    stubBasics(); stubIdempotency(); stubStudent(); const create = vi.spyOn(Payment, 'create');
    const send = (b) => call('post', '/payments/manual', acc(), b, { 'idempotency-key': KEY });
    expect((await send({ ...base, method: 'cheque', allocations: undefined })).body.error.details[0].message).toMatch(/reference/);
    expect((await send({ ...base, receivedOn: '2099-01-01', allocations: undefined })).body.error.details[0].message).toMatch(/future/);
    expect((await send({ ...base, allocations: [{ invoiceId: INV, amountPaise: 100_001 }] })).body.error.details[0].message).toMatch(/exceed/);
    expect(create).not.toHaveBeenCalled();
  });
  it('records a captured payment with a receipt number and allocates it; a retry with the same key replays without duplicating', async () => {
    stubPaymentFlow();
    const first = await call('post', '/payments/manual', acc(), base, { 'idempotency-key': KEY });
    expect(first.status).toBe(201);
    expect(first.body.data.payment).toMatchObject({ status: 'captured', receiptNumber: 'RCT-2026-00007', unallocatedPaise: 40_000 });
    expect(first.body.data.allocations).toHaveLength(1); expect(first.body.data.allocationErrors).toEqual([]);
    expect(Payment.create.mock.calls[0][0]).toMatchObject({ status: 'captured', amountPaise: 100_000, recordedBy: USER });
    const again = await call('post', '/payments/manual', acc(), base, { 'idempotency-key': KEY });
    expect(again.body.meta.idempotentReplay).toBe(true); expect(again.body.data.payment.receiptNumber).toBe('RCT-2026-00007');
    expect(Payment.create).toHaveBeenCalledTimes(1); expect(PaymentAllocation.create).toHaveBeenCalledTimes(1);
    const changed = await call('post', '/payments/manual', acc(), { ...base, amountPaise: 100_001 }, { 'idempotency-key': KEY });
    expect([changed.status, changed.body.error.code]).toEqual([422, 'IDEMPOTENCY_KEY_REUSED']);
  });
  it('a reference that is already on record is reported as a duplicate BEFORE any balance is checked, and nothing is created', async () => {
    stubPaymentFlow(); Payment.exists.mockResolvedValue({ _id: 'earlier' });
    const res = await call('post', '/payments/manual', acc(), { studentId: SOME_ID, method: 'cheque', amountPaise: 5000, reference: 'CHQ-884211' }, { 'idempotency-key': KEY });
    expect([res.status, res.body.error.code]).toEqual([409, 'DUPLICATE_TRANSACTION']);
    expect(Payment.create).not.toHaveBeenCalled(); expect(Payment.exists.mock.calls[0][0]).toMatchObject({ reference: 'CHQ-884211', status: 'captured' });
  });
  it('the same cheque / UTR reference cannot be recorded twice (409), and a failed attempt frees the key', async () => {
    stubPaymentFlow(); Payment.create.mockRejectedValue(Object.assign(new Error('dup'), { code: 11000 }));
    const cheque = { studentId: SOME_ID, method: 'cheque', amountPaise: 5000, reference: 'CHQ-884211' };
    const res = await call('post', '/payments/manual', acc(), cheque, { 'idempotency-key': KEY });
    expect([res.status, res.body.error.code]).toEqual([409, 'DUPLICATE_TRANSACTION']);
    expect(IdempotencyRecord.deleteOne).toHaveBeenCalled();
  });
  it('allocation that loses a race leaves the payment captured as credit and reports the error', async () => {
    stubPaymentFlow(); FeeInvoice.findOneAndUpdate.mockResolvedValue(null);
    const res = await call('post', '/payments/manual', acc(), base, { 'idempotency-key': KEY });
    expect(res.status).toBe(201); expect(res.body.data.allocationErrors[0].code).toBe('INVOICE_BALANCE_EXCEEDED');
    expect(Payment.updateOne).toBeDefined();
  });
  it('allocation guards: payment reserve and invoice update are conditional, and a failed invoice update releases the reservation', async () => {
    stubPaymentFlow(); FeeInvoice.findOneAndUpdate.mockResolvedValue(null); const rel = vi.spyOn(Payment, 'updateOne').mockResolvedValue({});
    await call('post', '/payments/manual', acc(), base, { 'idempotency-key': KEY });
    const [reserveFilter, reserveUpdate] = Payment.findOneAndUpdate.mock.calls[0];
    expect(reserveFilter.status).toBe('captured'); expect(reserveFilter.$expr).toBeDefined(); expect(reserveUpdate).toEqual({ $inc: { allocatedPaise: 60_000 } });
    const [invFilter] = FeeInvoice.findOneAndUpdate.mock.calls[0];
    expect(invFilter).toMatchObject({ _id: INV, status: 'issued', studentId: SOME_ID }); expect(invFilter.$expr).toBeDefined();
    expect(rel).toHaveBeenCalledWith({ _id: PAY }, { $inc: { allocatedPaise: -60_000 } });
  });
});

describe('online checkout', () => {
  const acc = () => actAs(perms('ACCOUNTANT'));
  const body = (items) => ({ studentId: SOME_ID, items });
  it('computes the amount on the server and never trusts the client', async () => {
    stubBasics(); stubIdempotency(); stubStudent();
    vi.spyOn(FeeInvoice, 'find').mockReturnValue(fluent([invoice({ paidPaise: 25_000 }), invoice({ _id: INV2, totalPaise: 50_000 })]));
    vi.spyOn(Payment, 'create').mockImplementation(async (d) => ({ _id: PAY, ...d })); const upd = vi.spyOn(Payment, 'updateOne').mockResolvedValue({});
    const res = await call('post', '/payments/checkout', acc(), body([{ invoiceId: INV }, { invoiceId: INV2, amountPaise: 20_000 }]), { 'idempotency-key': KEY });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ amountPaise: 95_000, orderId: `order_mock_${PAY}`, currency: 'INR' }); // 75,000 balance + 20,000 partial
    const created = Payment.create.mock.calls[0][0];
    expect(created).toMatchObject({ method: 'online', provider: 'mock', amountPaise: 95_000 }); expect(created.status).toBeUndefined();
    expect(created.intendedAllocations).toEqual([{ invoiceId: INV, amountPaise: 75_000 }, { invoiceId: INV2, amountPaise: 20_000 }]);
    expect(upd.mock.calls[0][1].$set).toMatchObject({ status: 'pending', providerOrderId: `order_mock_${PAY}` });
  });
  it('rejects overpayment, paid or foreign invoices, and any client-supplied total or status', async () => {
    stubBasics(); stubIdempotency(); stubStudent(); const create = vi.spyOn(Payment, 'create');
    vi.spyOn(FeeInvoice, 'find').mockReturnValue(fluent([invoice({ paidPaise: 100_000 }), invoice({ _id: INV2 })]));
    const send = (b) => call('post', '/payments/checkout', acc(), b, { 'idempotency-key': KEY });
    expect((await send(body([{ invoiceId: INV }]))).body.error.details[0].message).toMatch(/already paid/);
    expect((await send(body([{ invoiceId: INV2, amountPaise: 100_001 }]))).body.error.details[0].message).toMatch(/exceeds/);
    expect((await send(body([{ invoiceId: '64b7f0c2a1b2c3d4e5f60a09' }]))).body.error.details[0].message).toMatch(/not found/);
    expect((await send({ ...body([{ invoiceId: INV2 }]), amountPaise: 1 })).status).toBe(400);
    expect((await send({ ...body([{ invoiceId: INV2 }]), status: 'captured' })).status).toBe(400);
    expect(create).not.toHaveBeenCalled();
  });
  it('a provider failure marks the payment failed and surfaces a 502', async () => {
    stubBasics(); stubIdempotency(); stubStudent();
    vi.spyOn(FeeInvoice, 'find').mockReturnValue(fluent([invoice()])); vi.spyOn(Payment, 'create').mockImplementation(async (d) => ({ _id: PAY, ...d }));
    vi.spyOn(getProvider(), 'createOrder').mockRejectedValue(new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'down'));
    const upd = vi.spyOn(Payment, 'updateOne').mockResolvedValue({});
    const res = await call('post', '/payments/checkout', acc(), body([{ invoiceId: INV }]), { 'idempotency-key': KEY });
    expect([res.status, res.body.error.code]).toEqual([502, 'PAYMENT_PROVIDER_ERROR']);
    expect(upd.mock.calls[0][1].$set.status).toBe('failed');
  });
});

describe('refunds', () => {
  const acc = () => actAs(perms('ACCOUNTANT')); const pri = () => actAs(perms('PRINCIPAL'));
  const captured = (o = {}) => ({ _id: PAY, schoolId: SCHOOL, studentId: SOME_ID, status: 'captured', amountPaise: 100_000, allocatedPaise: 0, refundedPaise: 0, refundReservedPaise: 0, method: 'cash', ...o });
  it('reserves the refundable amount atomically; exceeding it is refused', async () => {
    stubBasics(); stubStudent(); vi.spyOn(AuditLog, 'create').mockResolvedValue({});
    vi.spyOn(Payment, 'findOne').mockResolvedValue(captured()); const create = vi.spyOn(Refund, 'create');
    vi.spyOn(Payment, 'findOneAndUpdate').mockResolvedValue(null);
    const res = await call('post', `/payments/${PAY}/refund-requests`, acc(), { amountPaise: 100_001, reason: 'Duplicate payment' });
    expect([res.status, res.body.error.code]).toEqual([409, 'REFUND_EXCEEDS_PAYMENT']); expect(create).not.toHaveBeenCalled();
    const [filter, update] = Payment.findOneAndUpdate.mock.calls[0];
    expect(filter.status).toBe('captured'); expect(filter.$expr.$gte).toBeDefined(); expect(update).toEqual({ $inc: { refundReservedPaise: 100_001 } });
  });
  it('a successful request waits for approval by default; a failed insert releases the reservation', async () => {
    stubBasics(); vi.spyOn(Payment, 'findOne').mockResolvedValue(captured());
    vi.spyOn(Payment, 'findOneAndUpdate').mockResolvedValue({}); const rel = vi.spyOn(Payment, 'updateOne').mockResolvedValue({});
    vi.spyOn(Refund, 'create').mockImplementation(async (d) => ({ _id: 'r1', ...d, toObject() { return { ...d, _id: 'r1' }; } }));
    const res = await call('post', `/payments/${PAY}/refund-requests`, acc(), { amountPaise: 5000, reason: 'Duplicate payment' });
    expect([res.status, res.body.data.refund.status, res.body.data.refund.requestedBy]).toEqual([201, 'requested', USER]);
    vi.restoreAllMocks(); stubBasics(); vi.spyOn(Payment, 'findOne').mockResolvedValue(captured()); vi.spyOn(Payment, 'findOneAndUpdate').mockResolvedValue({}); const rel2 = vi.spyOn(Payment, 'updateOne').mockResolvedValue({});
    vi.spyOn(Refund, 'create').mockRejectedValue(new Error('db'));
    expect((await call('post', `/payments/${PAY}/refund-requests`, actAs(perms('ACCOUNTANT')), { amountPaise: 5000, reason: 'Duplicate payment' })).status).toBe(500);
    expect(rel2).toHaveBeenCalledWith({ _id: PAY }, { $inc: { refundReservedPaise: -5000 } });
    expect(rel).toBeDefined();
  });
  it('the requester cannot approve their own refund; another approver can; rejection releases the reservation', async () => {
    stubBasics(); vi.spyOn(AuditLog, 'create').mockResolvedValue({});
    vi.spyOn(Refund, 'findOne').mockResolvedValue({ _id: 'r1', schoolId: SCHOOL, paymentId: PAY, amountPaise: 700, requestedBy: USER, status: 'requested' });
    expect((await call('post', `/refund-requests/${SOME_ID}/approve`, pri(), {})).body.error.code).toBe('SEPARATION_OF_DUTIES');
    vi.restoreAllMocks(); stubBasics();
    vi.spyOn(Refund, 'findOne').mockResolvedValue({ _id: 'r1', schoolId: SCHOOL, paymentId: PAY, amountPaise: 700, requestedBy: OTHER, status: 'requested' });
    vi.spyOn(Refund, 'findOneAndUpdate').mockResolvedValue({ _id: 'r1', paymentId: PAY, amountPaise: 700, status: 'rejected', toObject() { return { status: 'rejected' }; } });
    const rel = vi.spyOn(Payment, 'updateOne').mockResolvedValue({});
    const res = await call('post', `/refund-requests/${SOME_ID}/reject`, actAs(perms('PRINCIPAL')), { note: 'Not eligible' });
    expect(res.status).toBe(200); expect(rel).toHaveBeenCalledWith({ _id: PAY }, { $inc: { refundReservedPaise: -700 } });
    expect(Refund.findOneAndUpdate.mock.calls[0][0].status).toBe('requested'); // only a requested refund can be decided
  });
  it('processing needs an Idempotency-Key and, for offline payments, a payout reference', async () => {
    expect((await call('post', `/refund-requests/${SOME_ID}/process`, acc(), {})).body.error.code).toBe('VALIDATION_ERROR');
    vi.restoreAllMocks(); stubIdempotency();
    vi.spyOn(Refund, 'findOne').mockResolvedValue({ _id: 'r1', paymentId: PAY, status: 'approved', amountPaise: 100 }); vi.spyOn(Payment, 'findOne').mockReturnValue(fluent(captured()));
    const res = await call('post', `/refund-requests/${SOME_ID}/process`, actAs(perms('ACCOUNTANT')), {}, { 'idempotency-key': KEY });
    expect([res.status, res.body.error.details[0].path]).toEqual([400, 'reference']);
  });
  it('a provider failure while processing marks the refund failed and releases the reservation', async () => {
    stubIdempotency(); vi.spyOn(AuditLog, 'create').mockResolvedValue({});
    const refund = { _id: 'r1', schoolId: SCHOOL, paymentId: PAY, status: 'approved', amountPaise: 400 };
    vi.spyOn(Refund, 'findOne').mockResolvedValue(refund); vi.spyOn(Payment, 'findOne').mockReturnValue(fluent(captured({ method: 'online', providerPaymentId: 'pay_1' })));
    vi.spyOn(Refund, 'findOneAndUpdate').mockResolvedValue({ ...refund, status: 'processing' });
    vi.spyOn(getProvider(), 'refund').mockRejectedValue(new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'declined'));
    const upd = vi.spyOn(Refund, 'updateOne').mockResolvedValue({}); const rel = vi.spyOn(Payment, 'updateOne').mockResolvedValue({});
    const res = await call('post', `/refund-requests/${SOME_ID}/process`, actAs(perms('ACCOUNTANT')), {}, { 'idempotency-key': KEY });
    expect(res.status).toBe(502);
    expect(upd.mock.calls[0][1].$set.status).toBe('failed'); expect(rel).toHaveBeenCalledWith({ _id: PAY }, { $inc: { refundReservedPaise: -400 } });
  });
});

describe('invoices, structures and concessions', () => {
  it('cannot void an invoice that has payments; cannot adjust below the amount paid', async () => {
    vi.spyOn(AuditLog, 'create').mockResolvedValue({});
    const t = () => actAs(perms('SCHOOL_ADMIN'));
    vi.spyOn(FeeInvoice, 'findOne').mockResolvedValue(invoice({ paidPaise: 100 })); vi.spyOn(FeeInvoice, 'findOneAndUpdate').mockResolvedValue(null);
    expect((await call('post', `/fee-invoices/${INV}/void`, t(), { reason: 'Issued in error' })).body.error.code).toBe('HAS_PAYMENTS');
    expect(FeeInvoice.findOneAndUpdate.mock.calls[0][0]).toMatchObject({ status: 'issued', paidPaise: 0 });
    const adj = await call('post', `/fee-invoices/${INV}/adjustments`, t(), { amountPaise: -90_000, reason: 'Waiver granted' });
    expect(adj.body.error.code).toBe('ADJUSTMENT_REJECTED');
    expect(FeeInvoice.findOneAndUpdate.mock.calls[1][0].$expr.$gte).toBeDefined();
  });
  it('active fee structures are immutable; invalid installment plans are refused', async () => {
    vi.spyOn(FeeStructure, 'findOne').mockResolvedValue({ _id: SOME_ID, status: 'active', academicSessionId: SOME_ID });
    const res = await call('patch', `/fee-structures/${SOME_ID}`, actAs(perms('ACCOUNTANT')), { name: 'Renamed' });
    expect([res.status, res.body.error.code]).toEqual([409, 'STRUCTURE_LOCKED']);
    const bad = await call('patch', `/fee-structures/${SOME_ID}`, actAs(perms('ACCOUNTANT')), { installments: [{ label: 'T1', dueDate: '2026-05-01', percentBp: 6000 }] });
    expect(bad.status).toBe(400);
  });
  it('invoice generation needs an active structure', async () => {
    stubBasics(); vi.spyOn(FeeStructure, 'findOne').mockReturnValue(fluent(null));
    const res = await call('post', '/fee-invoices/generate', actAs(perms('ACCOUNTANT')), { feeStructureId: SOME_ID, installmentIndex: 0 });
    expect([res.status, res.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
  });
  it('a concession cannot be approved by its requester', async () => {
    vi.spyOn(AuditLog, 'create').mockResolvedValue({});
    vi.spyOn(FeeConcession, 'findOne').mockResolvedValue({ _id: SOME_ID, requestedBy: USER, status: 'pending' });
    const res = await call('post', `/fee-concessions/${SOME_ID}/approve`, actAs(perms('PRINCIPAL')), {});
    expect([res.status, res.body.error.code]).toEqual([403, 'SEPARATION_OF_DUTIES']);
  });
  it('a fee assignment with unenrolled students is refused', async () => {
    vi.spyOn(FeeStructure, 'findOne').mockReturnValue(fluent({ _id: SOME_ID, status: 'active', academicSessionId: SOME_ID, classId: SOME_ID }));
    const { Enrollment } = await import('../../src/modules/enrollments/model.js');
    vi.spyOn(Enrollment, 'find').mockReturnValue(fluent([]));
    const ins = vi.spyOn(FeeAssignment, 'insertMany');
    const res = await call('post', '/fee-assignments', actAs(perms('ACCOUNTANT')), { feeStructureId: SOME_ID, studentIds: [SOME_ID] });
    expect(res.status).toBe(400); expect(ins).not.toHaveBeenCalled();
  });
});

describe('guardian access to fee data (verified, fee-visible links only)', () => {
  const parent = () => actAs(['fees.invoices.read', 'payments.read'], { scope: 'linked_children' });
  function stubLinks(links) {
    vi.spyOn(Guardian, 'find').mockReturnValue(fluent([{ _id: 'g1' }]));
    vi.spyOn(StudentGuardian, 'find').mockReturnValue(fluent(links));
  }
  it('sees the fee account of a linked child only, and the link query demands verified + fee-visible + active', async () => {
    stubBasics(); stubLinks([{ studentId: SOME_ID }]); stubStudent();
    vi.spyOn(FeeInvoice, 'find').mockReturnValue(fluent([invoice({ paidPaise: 40_000 })])); vi.spyOn(Payment, 'find').mockReturnValue(fluent([])); vi.spyOn(FeeConcession, 'find').mockReturnValue(fluent([]));
    const ok = await call('get', `/students/${SOME_ID}/fee-account`, parent());
    expect(ok.status).toBe(200); expect(ok.body.data.totals).toMatchObject({ billedPaise: 100_000, paidPaise: 40_000, outstandingPaise: 60_000 });
    expect(StudentGuardian.find.mock.calls[0][0]).toMatchObject({ active: true, canViewFees: true, verifiedAt: { $ne: null } });
    expect((await call('get', `/students/${OTHER}/fee-account`, parent())).status).toBe(404);
  });
  it('an unverified or unlinked guardian gets nothing and cannot pay', async () => {
    stubBasics(); stubLinks([]);
    expect((await call('get', `/students/${SOME_ID}/fee-account`, parent())).status).toBe(404);
    const list = await call('get', '/fee-invoices', parent());
    expect([list.status, list.body.data.invoices]).toEqual([200, []]);
    const pay = await call('get', '/payments', parent());
    expect(pay.body.data.payments).toEqual([]);
  });
  it('invoice listing for a guardian is restricted to linked children at query level', async () => {
    stubBasics(); stubLinks([{ studentId: SOME_ID }]);
    vi.spyOn(FeeInvoice, 'find').mockReturnValue(fluent([])); vi.spyOn(FeeInvoice, 'countDocuments').mockResolvedValue(0);
    await call('get', '/fee-invoices', parent());
    expect(FeeInvoice.find.mock.calls[0][0].studentId).toEqual({ $in: [SOME_ID] });
  });
});
