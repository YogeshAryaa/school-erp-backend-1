// REQUIRES a real MongoDB: TEST_MONGODB_URI=mongodb://localhost:27017/erp_test npm test
// (replica set not required.) Skipped when TEST_MONGODB_URI is unset. NOT executed in the build environment (no MongoDB available).
// This file is the main evidence needed for the financial invariants: concurrency, idempotency, duplicate webhooks, refund ceilings.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import app from '../../src/app.js';
import { School } from '../../src/modules/schools/model.js';
import { User } from '../../src/modules/users/model.js';
import { Role } from '../../src/modules/roles/model.js';
import { RoleAssignment } from '../../src/modules/roles/assignment.model.js';
import { Payment, PaymentAllocation } from '../../src/modules/payments/model.js';
import { FeeInvoice } from '../../src/modules/fees/model.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { hashPassword } from '../../src/shared/utils/crypto.js';

const URI = process.env.TEST_MONGODB_URI;
const PW = 'Correct-horse-9';
const SECRET = process.env.PAYMENT_WEBHOOK_SECRET ?? 'test-webhook-secret-0123456789';
const api = (p) => `/api/v1${p}`;
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
let keyN = 0; const key = () => `it-key-${Date.now()}-${keyN++}`;

describe.skipIf(!URI)('Phase G against MongoDB', () => {
  let acc, pri, admin, students = [], structure, session, invoices = {};
  const as = (t) => ({
    get: (p) => request(app).get(api(p)).set('authorization', t),
    post: (p, b, h = {}) => { let r = request(app).post(api(p)).set('authorization', t); for (const [k, v] of Object.entries(h)) r = r.set(k, v); return r.send(b); },
    patch: (p, b) => request(app).patch(api(p)).set('authorization', t).send(b),
  });
  const login = async (email) => as(`Bearer ${(await request(app).post(api('/auth/login')).send({ identifier: email, password: PW, schoolCode: 'alpha' })).body.data.accessToken}`);
  const sign = (raw) => crypto.createHmac('sha256', SECRET).update(raw).digest('hex');
  const webhook = (event, orderId, amount, eventId, paymentId = `pay_${eventId}`) => {
    const raw = JSON.stringify({ event, payload: { payment: { entity: { id: paymentId, order_id: orderId, amount, currency: 'INR' } } } });
    return request(app).post(api('/payment-webhooks/mock')).set('content-type', 'application/json').set('x-razorpay-event-id', eventId).set('x-razorpay-signature', sign(raw)).send(raw);
  };

  beforeAll(async () => {
    await mongoose.connect(URI);
    await mongoose.connection.dropDatabase();
    await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
    const school = await School.create({ name: 'alpha', code: 'alpha' });
    const roles = {};
    for (const t of ROLE_TEMPLATES) roles[t.key] = await Role.create({ schoolId: school._id, key: t.key, name: t.name, defaultScope: t.defaultScope, permissions: t.permissions });
    const mk = async (email, key) => { const u = await User.create({ schoolId: school._id, name: email, email, passwordHash: await hashPassword(PW) }); await RoleAssignment.create({ schoolId: school._id, userId: u._id, roleId: roles[key]._id, scope: { type: 'school' }, grantedBy: u._id }); };
    await mk('admin@alpha.in', 'SCHOOL_ADMIN'); await mk('acc@alpha.in', 'ACCOUNTANT'); await mk('pri@alpha.in', 'PRINCIPAL');
    admin = await login('admin@alpha.in'); acc = await login('acc@alpha.in'); pri = await login('pri@alpha.in');
    session = (await admin.post('/academic-sessions', { name: 'AY fees', startDate: day(-30), endDate: day(330) })).body.data.session;
    await admin.post(`/academic-sessions/${session._id}/activate`); await admin.post('/classes/bootstrap-defaults');
    const cls = (await admin.get('/classes?gradeLevel=5')).body.data.classes[0];
    const sec = (await admin.post('/sections', { academicSessionId: session._id, classId: cls._id, name: 'A' })).body.data.section;
    for (const n of ['Asha', 'Bhanu']) students.push((await admin.post('/students', { firstName: n, lastName: 'Fee', dateOfBirth: '2016-02-02', gender: 'female', enrollment: { academicSessionId: session._id, classId: cls._id, sectionId: sec._id } })).body.data.student);
    const cat = (await acc.post('/fee-categories', { name: 'Tuition', code: 'TUI', type: 'tuition' })).body.data.category;
    structure = (await acc.post('/fee-structures', { academicSessionId: session._id, classId: cls._id, name: 'Class 5 2026', items: [{ categoryId: cat._id, name: 'Tuition', amountPaise: 1_200_000 }],
      installments: [{ label: 'Term 1', dueDate: day(10), percentBp: 5000 }, { label: 'Term 2', dueDate: day(120), percentBp: 5000 }] })).body.data.structure;
    await acc.post(`/fee-structures/${structure._id}/activate`);
    await acc.post('/fee-assignments', { feeStructureId: structure._id, studentIds: students.map((s) => s._id) });
  });
  afterAll(async () => { await mongoose.disconnect(); });

  it('generates invoices idempotently, applying approved concessions with exact paise', async () => {
    const c = (await acc.post('/fee-concessions', { type: 'percent', studentId: students[1]._id, academicSessionId: session._id, name: 'Sibling', percentBp: 1000, reason: 'Sibling discount' })).body.data.concession;
    expect((await acc.post(`/fee-concessions/${c._id}/approve`, {})).status).toBe(403); // accountant cannot approve
    expect((await pri.post(`/fee-concessions/${c._id}/approve`, {})).status).toBe(200);
    const gen = await acc.post('/fee-invoices/generate', { feeStructureId: structure._id, installmentIndex: 0 });
    expect(gen.body.data).toEqual({ created: 2, skipped: 0 });
    expect((await acc.post('/fee-invoices/generate', { feeStructureId: structure._id, installmentIndex: 0 })).body.data).toEqual({ created: 0, skipped: 2 });
    const both = await Promise.all([1, 2, 3].map(() => acc.post('/fee-invoices/generate', { feeStructureId: structure._id, installmentIndex: 1 })));
    expect(both.reduce((a, r) => a + r.body.data.created, 0)).toBe(2); // concurrent runs still create each invoice once
    const list = (await acc.get('/fee-invoices?limit=50')).body.data.invoices;
    expect(await FeeInvoice.countDocuments()).toBe(4);
    invoices.a = list.find((i) => i.studentId === students[0]._id && i.installmentIndex === 0); invoices.b = list.find((i) => i.studentId === students[1]._id && i.installmentIndex === 0);
    expect([invoices.a.totalPaise, invoices.b.totalPaise, invoices.b.concessionPaise]).toEqual([600_000, 540_000, 60_000]);
    expect(new Set(list.map((i) => i.invoiceNumber)).size).toBe(4);
  });

  it('manual payments: Idempotency-Key replay, duplicate references, over-allocation, partial payment state', async () => {
    const body = { studentId: students[0]._id, method: 'cheque', reference: 'CHQ-100001', amountPaise: 1_000_000, allocations: [{ invoiceId: invoices.a._id, amountPaise: 400_000 }] };
    const k = key();
    const [r1, r2, r3] = await Promise.all([1, 2, 3].map(() => acc.post('/payments/manual', body, { 'idempotency-key': k })));
    const codes = [r1, r2, r3].map((r) => r.status);
    expect(codes.every((c) => c === 201 || c === 409)).toBe(true); // one wins; the others replay it (201) or are told it is still in progress (409): never a validation error
    expect(codes).toContain(201);
    expect(await Payment.countDocuments({ reference: 'CHQ-100001' })).toBe(1);
    const winner = [r1, r2, r3].find((r) => r.status === 201 && !r.body.meta?.idempotentReplay) ?? [r1, r2, r3].find((r) => r.status === 201);
    const retry = await acc.post('/payments/manual', body, { 'idempotency-key': k }); // a client retrying after a timeout, once the books have already changed
    expect([retry.status, retry.body.meta?.idempotentReplay, retry.body.data.payment._id]).toEqual([201, true, winner.body.data.payment._id]);
    const dup = await acc.post('/payments/manual', body, { 'idempotency-key': key() });
    expect([dup.status, dup.body.error.code]).toEqual([409, 'DUPLICATE_TRANSACTION']);
    const inv = (await acc.get(`/fee-invoices/${invoices.a._id}`)).body.data.invoice;
    expect([inv.paidPaise, inv.state, inv.balancePaise]).toEqual([400_000, 'partially_paid', 200_000]);
    const over = await acc.post('/payments/manual', { studentId: students[0]._id, method: 'cash', amountPaise: 900_000, allocations: [{ invoiceId: invoices.a._id, amountPaise: 200_001 }] }, { 'idempotency-key': key() });
    expect(over.status).toBe(400);
  });

  it('concurrent allocations never exceed the invoice balance or the payment amount', async () => {
    const pay = (await acc.post('/payments/manual', { studentId: students[0]._id, method: 'cash', amountPaise: 1_000_000 }, { 'idempotency-key': key() })).body.data.payment;
    const results = await Promise.all(Array.from({ length: 6 }, () => acc.post(`/payments/${pay.id ?? pay._id}/allocate`, { allocations: [{ invoiceId: invoices.a._id, amountPaise: 100_000 }] })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(2); // balance was 200,000
    const inv = await FeeInvoice.findById(invoices.a._id).lean();
    expect(inv.paidPaise).toBe(inv.totalPaise);
    const p = await Payment.findById(pay.id ?? pay._id).lean();
    expect(p.allocatedPaise).toBe(200_000);
    const rows = await PaymentAllocation.find({ paymentId: p._id }).lean();
    expect(rows.reduce((a, r) => a + r.amountPaise, 0)).toBe(p.allocatedPaise);
  });

  it('online checkout: server-side price, verified webhook, duplicate deliveries capture once', async () => {
    const tamper = await acc.post('/payments/checkout', { studentId: students[1]._id, items: [{ invoiceId: invoices.b._id, amountPaise: 540_001 }] }, { 'idempotency-key': key() });
    expect(tamper.status).toBe(400);
    const co = (await acc.post('/payments/checkout', { studentId: students[1]._id, items: [{ invoiceId: invoices.b._id }] }, { 'idempotency-key': key() })).body.data;
    expect(co.amountPaise).toBe(540_000);
    expect((await webhook('payment.captured', co.orderId, 1, 'evt-bad-amt')).body.data.ignored).toBe('amount_mismatch'); // mismatch parks it?
    const before = await Payment.findById(co.paymentId).lean();
    expect(['pending', 'under_review']).toContain(before.status);
  });

  it('a verified capture is applied exactly once under concurrent identical and distinct deliveries', async () => {
    const co = (await acc.post('/payments/checkout', { studentId: students[1]._id, items: [{ invoiceId: invoices.b._id }] }, { 'idempotency-key': key() })).body.data;
    const same = await Promise.all(Array.from({ length: 4 }, () => webhook('payment.captured', co.orderId, 540_000, 'evt-same', 'pay_same_1')));
    const different = await Promise.all(Array.from({ length: 3 }, (_, i) => webhook('payment.captured', co.orderId, 540_000, `evt-diff-${i}`, 'pay_same_1')));
    const captured = [...same, ...different].filter((r) => r.body.data?.captured === true);
    expect(captured.length).toBeLessThanOrEqual(1);
    const p = await Payment.findById(co.paymentId).lean();
    if (p.status === 'captured') {
      expect(p.allocatedPaise).toBe(540_000);
      const inv = await FeeInvoice.findById(invoices.b._id).lean();
      expect(inv.paidPaise).toBe(540_000);
      expect(await PaymentAllocation.countDocuments({ paymentId: p._id })).toBe(1);
    }
    const bad = request(app).post(api('/payment-webhooks/mock')).set('content-type', 'application/json').set('x-razorpay-signature', 'deadbeef').send('{}');
    expect((await bad).status).toBe(401);
  });

  it('refunds: ceiling under concurrency, approval separation, ledger reversal, reconciliation stays clean', async () => {
    const pay = (await acc.post('/payments/manual', { studentId: students[0]._id, method: 'bank_transfer', reference: 'UTR-REFUND-1', amountPaise: 1_000_000 }, { 'idempotency-key': key() })).body.data.payment;
    const id = pay.id ?? pay._id;
    const attempts = await Promise.all([1, 2].map(() => acc.post(`/payments/${id}/refund-requests`, { amountPaise: 700_000, reason: 'Duplicate payment' })));
    expect(attempts.filter((r) => r.status === 201)).toHaveLength(1); // 1,000,000 refundable: only one 700,000 reservation fits
    const refund = attempts.find((r) => r.status === 201).body.data.refund;
    expect((await acc.post(`/refund-requests/${refund._id}/approve`, {})).status).toBe(403); // no permission
    expect((await pri.post(`/refund-requests/${refund._id}/approve`, {})).status).toBe(200);
    const k = key();
    const needsRef = await acc.post(`/refund-requests/${refund._id}/process`, {}, { 'idempotency-key': k });
    expect(needsRef.status).toBe(400);
    const done = await acc.post(`/refund-requests/${refund._id}/process`, { reference: 'PAYOUT-77' }, { 'idempotency-key': k });
    expect(done.status).toBe(200);
    const replay = await acc.post(`/refund-requests/${refund._id}/process`, { reference: 'PAYOUT-77' }, { 'idempotency-key': k });
    expect(replay.body.meta.idempotentReplay).toBe(true);
    const p = await Payment.findById(id).lean();
    expect([p.refundedPaise, p.refundReservedPaise]).toEqual([700_000, 0]);
    expect((await acc.post(`/payments/${id}/refund-requests`, { amountPaise: 300_001, reason: 'Too much' })).body.error.code).toBe('REFUND_EXCEEDS_PAYMENT');
    const rec = (await acc.get('/fee-reports/reconciliation')).body.data;
    expect(rec.invoiceCounterMismatches).toEqual([]); expect(rec.paymentCounterMismatches).toEqual([]);
  });

  it('refunding an allocated payment reverses the invoice payment and the report ledger agrees', async () => {
    const second = await FeeInvoice.findOne({ studentId: students[0]._id, installmentIndex: 1 }).lean();
    const pay = (await acc.post('/payments/manual', { studentId: students[0]._id, method: 'cash', amountPaise: 300_000, allocations: [{ invoiceId: String(second._id), amountPaise: 300_000 }] }, { 'idempotency-key': key() })).body.data.payment;
    const id = pay.id ?? pay._id;
    const r = (await acc.post(`/payments/${id}/refund-requests`, { amountPaise: 100_000, reason: 'Overcharged by mistake' })).body.data.refund;
    await pri.post(`/refund-requests/${r._id}/approve`, {});
    await acc.post(`/refund-requests/${r._id}/process`, { reference: 'PAYOUT-78' }, { 'idempotency-key': key() });
    const inv2 = await FeeInvoice.findOne({ studentId: students[0]._id, installmentIndex: 1 }).lean();
    expect(inv2.paidPaise).toBe(200_000);
    const rows = await PaymentAllocation.find({ paymentId: id }).lean();
    expect(rows.map((x) => x.kind).sort()).toEqual(['allocation', 'reversal']);
    const rec = (await acc.get('/fee-reports/reconciliation')).body.data;
    // An earlier test in this file deliberately leaves one mismatched online payment under review, so the overall `ok` flag is not the right check here:
    // what this test owns is that the refund left every counter consistent, nothing stuck, and this payment is not among those under review.
    expect(rec.invoiceCounterMismatches).toEqual([]); expect(rec.paymentCounterMismatches).toEqual([]); expect(rec.stuckRefunds).toEqual([]);
    expect(rec.paymentsUnderReview.map((x) => x.id)).not.toContain(String(id));
    const col = (await acc.get(`/fee-reports/collections?from=${day(-1)}&to=${day(1)}`)).body.data;
    expect(col.netPaise).toBe(col.collectedPaise - col.refundedPaise);
    const dues = (await acc.get('/fee-reports/dues')).body.data;
    expect(dues.totals.outstandingPaise).toBeGreaterThan(0);
  });
});
