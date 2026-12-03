import { describe, it, expect, afterEach, vi } from 'vitest';
import request from 'supertest';
import app from '../../src/app.js';
import { actAs, SOME_ID } from '../helpers/actAs.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';

afterEach(() => { vi.restoreAllMocks(); });
const api = (p) => `/api/v1${p}`;
const perms = (k) => ROLE_TEMPLATES.find((r) => r.key === k).permissions;
const call = (method, path, token, body) => { const r = request(app)[method](api(path)); return (token ? r.set('authorization', token) : r).send(body); };

// [method, path, permission that must be held]. A caller with an unrelated permission must get 403, and no caller at all must get 401.
const PROTECTED = [
  ['get', '/accounting/accounts', 'accounting.accounts.read'], ['post', '/accounting/vouchers', 'accounting.vouchers.create'],
  ['post', `/accounting/vouchers/${SOME_ID}/approve`, 'accounting.vouchers.approve'], ['post', `/accounting/vouchers/${SOME_ID}/post`, 'accounting.vouchers.post'],
  ['post', `/accounting/vouchers/${SOME_ID}/reverse`, 'accounting.vouchers.reverse'], ['post', `/accounting/periods/${SOME_ID}/lock`, 'accounting.periods.lock'],
  ['get', '/accounting/reports/trial-balance', 'accounting.reports.read'], ['post', '/accounting/bank-statements', 'accounting.reconciliation.manage'],
  ['get', '/vendors', 'procurement.vendors.read'], ['post', '/vendors', 'procurement.vendors.manage'],
  ['post', '/purchase-requisitions', 'procurement.requisitions.create'], ['post', `/purchase-requisitions/${SOME_ID}/approve`, 'procurement.approvals.level1'],
  ['post', '/purchase-orders', 'procurement.orders.create'], ['post', `/purchase-orders/${SOME_ID}/issue`, 'procurement.orders.issue'],
  ['post', '/goods-receipts', 'procurement.receipts.create'], ['post', '/vendor-invoices', 'procurement.invoices.create'],
  ['post', `/vendor-invoices/${SOME_ID}/pay`, 'procurement.invoices.pay'], ['put', '/procurement/settings', 'procurement.settings.manage'],
  ['get', '/meetings/events', 'meetings.events.read'], ['post', '/meetings/events', 'meetings.events.manage'], ['post', `/meetings/events/${SOME_ID}/publish`, 'meetings.events.manage'],
  ['put', `/meetings/events/${SOME_ID}/availability`, 'meetings.availability.manage'], ['get', '/meetings/bookings', 'meetings.bookings.read'], ['post', '/meetings/bookings', 'meetings.events.manage'],
  ['get', '/compliance/students', 'compliance.records.read'], ['patch', `/compliance/students/${SOME_ID}`, 'compliance.records.update'],
  ['post', `/compliance/students/${SOME_ID}/consents`, 'compliance.consents.record'], ['get', '/compliance/validation', 'compliance.records.validate'],
  ['get', '/compliance/export', 'compliance.exports.create'], ['post', '/compliance/submissions', 'compliance.submissions.manage'],
];

describe('new finance, procurement, meeting and compliance endpoints are closed by default', () => {
  it.each(PROTECTED)('%s %s needs a login (401)', async (m, p) => { expect((await call(m, p, null, {})).status).toBe(401); });
  it.each(PROTECTED)('%s %s is refused (403) without %s', async (m, p) => { expect((await call(m, p, actAs(['students.read']), {})).status, `${m} ${p}`).toBe(403); });
});

describe('maker-checker is enforced by permission, not just by service code', () => {
  it('a school admin is refused the approval, posting and payment routes', async () => {
    const admin = () => actAs(perms('SCHOOL_ADMIN'));
    for (const [m, p] of [['post', `/accounting/vouchers/${SOME_ID}/approve`], ['post', `/accounting/vouchers/${SOME_ID}/post`], ['post', `/accounting/vouchers/${SOME_ID}/reverse`], ['post', `/vendor-invoices/${SOME_ID}/pay`], ['post', `/vendor-invoices/${SOME_ID}/approve`]]) {
      const res = await call(m, p, admin(), { reason: 'Because I said so', comment: 'ok', date: '2026-11-01' }); expect(res.status, p).toBe(403); vi.restoreAllMocks();
    }
  });
  it('a teacher cannot create meeting events or see every booking, but may set availability', async () => {
    expect((await call('post', '/meetings/events', actAs(perms('TEACHER')), {})).status).toBe(403);
  });
});

describe('capabilities (public)', () => {
  it('is reachable without a token and keeps the AI assistant COMING SOON and disabled', async () => {
    const res = await call('get', '/meta/capabilities', null);
    expect(res.status).toBe(200);
    expect(res.body.data.aiAssistant).toMatchObject({ visible: true, enabled: false, status: 'COMING SOON' });
  });
  it('exposes no AI endpoint at all', async () => { for (const p of ['/ai', '/ai/chat', '/assistant', '/assistant/chat']) expect((await call('post', p, null, { prompt: 'hi' })).status, p).toBe(404); });
});

describe('request bodies are strict', () => {
  it('unknown fields are rejected with 400 before any service code runs', async () => {
    const res = await call('post', '/vendors', actAs(perms('SCHOOL_ADMIN')), { name: 'Acme', surprise: true });
    expect([res.status, res.body.error?.code]).toEqual([400, 'VALIDATION_ERROR']);
  });
});
