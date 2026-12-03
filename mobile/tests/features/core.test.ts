import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError, api, configureApi, extractItems, fetchBinary, getAccessToken, list, newIdempotencyKey, normalizeBaseUrl, refreshSession, setAccessToken } from '../../src/api/client';
import { formatDate, formatMoney, getPath, humanize, isDateOnly, isTimeOfDay, paiseToRupees, rupeesToPaise, statusTone, toQuery } from '../../src/lib/format';
import { buildBody, buildQuery, coerceField, initialValues, setPath, validateFields } from '../../src/engine/formData';

type Call = { url: string; init: any };
const reply = (status: number, json: unknown, headers: Record<string, string> = {}) => ({ status, ok: status >= 200 && status < 300, text: async () => (json === undefined ? '' : JSON.stringify(json)), headers: { get: (k: string) => headers[k.toLowerCase()] ?? null } });
function fake(script: (c: Call, n: number) => any) {
  const calls: Call[] = [];
  configureApi({ baseUrl: 'https://erp.test/api/v1/', fetchImpl: async (url, init) => { calls.push({ url, init }); return script({ url, init }, calls.length); } });
  return calls;
}
beforeEach(() => { setAccessToken('tok1'); configureApi({ onAuthLost: null }); });

test('requests carry the bearer token, JSON body and query; the envelope is unwrapped', async () => {
  const calls = fake(() => reply(200, { success: true, data: { ok: 1 }, meta: { total: 5 } }));
  const r = await api.post('/things', { a: 1 }, { idempotencyKey: 'k-12345678' });
  assert.deepEqual(r, { data: { ok: 1 }, meta: { total: 5 } });
  assert.equal(calls[0].url, 'https://erp.test/api/v1/things');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tok1');
  assert.equal(calls[0].init.headers['Idempotency-Key'], 'k-12345678');
  assert.equal(calls[0].init.headers['Content-Type'], 'application/json');
  assert.equal(calls[0].init.body, '{"a":1}');
  assert.equal(calls[0].init.credentials, 'include');
  await api.get('/things', { page: 2, q: 'a b', skip: '', none: undefined });
  assert.equal(calls[1].url, 'https://erp.test/api/v1/things?page=2&q=a%20b');
  assert.equal(calls[1].init.body, undefined);
});

test('uploads send form data without forcing a content type', async () => {
  const calls = fake(() => reply(200, { success: true, data: {}, meta: {} }));
  const fd = { fake: 'formdata' };
  await api.uploadPut('/school/logo', fd);
  assert.equal(calls[0].init.method, 'PUT');
  assert.equal(calls[0].init.body, fd);
  assert.equal(calls[0].init.headers['Content-Type'], undefined);
});

test('errors become ApiError with code, field errors and request id', async () => {
  fake(() => reply(400, { success: false, error: { code: 'VALIDATION_ERROR', message: 'Invalid input', details: [{ location: 'body', path: 'name', message: 'Required' }, { path: 'name', message: 'second' }] }, meta: { requestId: 'r-1' } }));
  await assert.rejects(api.post('/x', {}), (e: any) => e instanceof ApiError && e.status === 400 && e.code === 'VALIDATION_ERROR' && e.requestId === 'r-1' && e.fieldErrors.name === 'Required');
  fake(() => reply(409, { success: false, error: { code: 'CONFLICT', message: 'Changed' } }));
  await assert.rejects(api.patch('/x', {}), (e: any) => e.isConflict);
  fake(() => reply(502, undefined));
  await assert.rejects(api.get('/x'), (e: any) => e.status === 502 && e.code === 'HTTP_ERROR' && /Unexpected response/.test(e.message));
  fake(() => { throw new Error('socket'); });
  await assert.rejects(api.get('/x'), (e: any) => e.isNetwork && e.code === 'NETWORK_ERROR');
  fake(() => reply(204, undefined));
  assert.equal((await api.delete('/x')).data, undefined);
});

test('a 401 refreshes once, retries with the new token, and a shared refresh is single-flight', async () => {
  const calls = fake(({ url, init }, n) => {
    if (url.endsWith('/auth/refresh')) return reply(200, { success: true, data: { accessToken: 'tok2' }, meta: {} });
    return init.headers.Authorization === 'Bearer tok1' ? reply(401, { success: false, error: { code: 'UNAUTHENTICATED', message: 'expired' } }) : reply(200, { success: true, data: { n }, meta: {} });
  });
  const [a, b] = await Promise.all([api.get('/a'), api.get('/b')]);
  assert.ok(a.data && b.data);
  assert.equal(getAccessToken(), 'tok2');
  assert.equal(calls.filter((c) => c.url.endsWith('/auth/refresh')).length, 1, 'one refresh for two failures');
  assert.equal(calls.filter((c) => c.url.endsWith('/a')).length, 2);
});

test('a failed refresh clears the token and signs the person out; login is never retried', async () => {
  let lost = 0;
  const calls = fake(({ url }) => (url.endsWith('/auth/refresh') ? reply(401, { success: false, error: { code: 'X', message: 'no' } }) : reply(401, { success: false, error: { code: 'UNAUTHENTICATED', message: 'expired' } })));
  configureApi({ onAuthLost: () => { lost += 1; } });
  await assert.rejects(api.get('/me'), (e: any) => e.status === 401);
  assert.equal(lost, 1); assert.equal(getAccessToken(), null);
  const before = calls.length;
  setAccessToken('t');
  await assert.rejects(api.post('/auth/login', {}), (e: any) => e.status === 401);
  assert.equal(calls.length, before + 1, 'no refresh attempt for login');
  fake(() => reply(500, { success: false }));
  assert.equal(await refreshSession(), false);
});

test('collections normalise to items; binaries keep their filename and type', async () => {
  assert.deepEqual(extractItems([1, 2]), [1, 2]);
  assert.deepEqual(extractItems({ items: [1] }), [1]);
  assert.deepEqual(extractItems({ roles: [1, 2], total: 2 }), [1, 2]);
  assert.deepEqual(extractItems({ a: [1], b: [2] }), []);
  fake(() => reply(200, { success: true, data: { students: [{ id: 1 }] }, meta: { page: 1, total: 1 } }));
  const l = await list('/students');
  assert.equal(l.items.length, 1); assert.equal(l.meta.total, 1);
  fake(() => reply(200, undefined, { 'content-disposition': 'attachment; filename="receipt-7.pdf"', 'content-type': 'application/pdf' }));
  const f = await fetchBinary('/payments/1/receipt');
  assert.equal(f.filename, 'receipt-7.pdf'); assert.equal(f.contentType, 'application/pdf');
  fake(() => reply(403, { success: false, error: { code: 'FORBIDDEN', message: 'No' } }));
  await assert.rejects(fetchBinary('/x'), (e: any) => e.code === 'FORBIDDEN');
});

test('small client helpers', () => {
  assert.equal(normalizeBaseUrl(' https://a.b/api/v1/// '), 'https://a.b/api/v1');
  assert.match(newIdempotencyKey(), /^[A-Za-z0-9_-]{8,64}$/);
  assert.notEqual(newIdempotencyKey(), newIdempotencyKey());
});

test('money is shown with Indian grouping and converted exactly', () => {
  assert.equal(formatMoney(123456), '₹1,234.56');
  assert.equal(formatMoney(10000000), '₹1,00,000');
  assert.equal(formatMoney(-50), '-₹0.50');
  assert.equal(formatMoney(null), '—');
  assert.equal(rupeesToPaise('₹1,234.56'), 123456);
  assert.equal(rupeesToPaise('0.29'), 29);
  assert.equal(rupeesToPaise(19.99), 1999);
  assert.ok(Number.isNaN(rupeesToPaise('abc')));
  assert.equal(paiseToRupees(250), 2.5);
});

test('dates, titles and queries', () => {
  assert.equal(formatDate('2026-04-01'), '1 Apr 2026');
  assert.equal(formatDate(null), '—');
  assert.ok(isDateOnly('2026-02-28') && !isDateOnly('2026-13-01') && !isDateOnly('1/2/2026'));
  assert.ok(isTimeOfDay('07:05') && !isTimeOfDay('24:00') && !isTimeOfDay('7:5'));
  assert.equal(humanize('fee_concession'), 'Fee concession');
  assert.equal(statusTone('failed'), 'danger'); assert.equal(statusTone('completed'), 'success');
  assert.equal(getPath({ a: { b: [{ c: 5 }] } }, 'a.b.0.c'), 5);
  assert.equal(toQuery({ a: [1, 2], b: 'x y', c: '' }), '?a=1&a=2&b=x%20y');
});

test('forms: defaults, validation, coercion and body building', () => {
  const fields: any[] = [
    { kind: 'text', name: 'name', label: 'Name', required: true, minLength: 3 },
    { kind: 'integer', name: 'n', label: 'N', min: 1, max: 5 },
    { kind: 'money', name: 'fee', label: 'Fee' },
    { kind: 'switch', name: 'on', label: 'On' },
    { kind: 'multiselect', name: 'days', label: 'Days', options: [{ value: '1', label: 'Mon' }] },
    { kind: 'text', name: 'a.b', label: 'Nested' },
    { kind: 'select', name: 's', label: 'S', options: [{ value: 'x', label: 'X' }], showWhen: (v: any) => v.on === true, required: true },
  ];
  const v = initialValues(fields, {});
  assert.deepEqual(Object.keys(validateFields(fields, v)), ['name']);
  assert.equal(validateFields(fields, { ...v, name: 'ab' }).name !== undefined, true);
  assert.deepEqual(Object.keys(validateFields(fields, { ...v, name: 'abc', n: '9', on: true })).sort(), ['n', 's']);
  assert.equal(coerceField(fields[1], '3'), 3);
  assert.equal(coerceField(fields[2], '12.50'), 1250);
  assert.equal(coerceField(fields[1], ''), undefined);
  const body = buildBody({ fields }, { ...v, name: ' Asha ', n: '2', fee: '1,000', on: false, days: ['1'], 'a.b': 'z' });
  assert.deepEqual(body, { name: 'Asha', n: 2, fee: 100000, on: false, days: ['1'], a: { b: 'z' } });
  assert.deepEqual(buildBody({ fields, toBody: (b: any) => ({ x: b.name }) }, { ...v, name: 'Q' }), { x: 'Q' });
  assert.deepEqual(buildQuery([{ kind: 'text', name: 'q', label: 'q' }, { kind: 'select', name: 'status', label: 's', options: [] }] as any, { q: ' hi ', status: '' }), { q: 'hi' });
  const t: any = {}; setPath(t, 'x.y.z', 1); assert.deepEqual(t, { x: { y: { z: 1 } } });
});
