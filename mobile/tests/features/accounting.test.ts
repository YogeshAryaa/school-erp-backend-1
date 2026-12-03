import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { BACKEND, backendAvailable, contractIssues } from '../helpers/backend';
import { accountToBody, budgetBody, statementAmount, voucherCan, voucherCheck, voucherNote, voucherToBody, voucherToForm, voucherTotals } from '../../src/features/ledger/accountingLogic';

const mod = (f: string) => import(pathToFileURL(`${BACKEND}/src/modules/accounting/${f}`).href);
const ID = '507f1f77bcf86cd799439011'; const ID2 = '507f1f77bcf86cd799439012';

test('voucher totals and live note', () => {
  const rows = [{ debitMinor: '1,250.50', creditMinor: '' }, { debitMinor: '', creditMinor: '1250.50' }];
  assert.deepEqual(voucherTotals(rows), { debit: 125050, credit: 125050, difference: 0, invalid: false });
  assert.equal(voucherNote({ lines: rows })?.tone, 'success');
  assert.equal(voucherNote({ lines: [{ debitMinor: '100' }, { creditMinor: '90' }] })?.tone, 'danger');
  assert.equal(voucherNote({ lines: [{ debitMinor: 'abc' }] })?.tone, 'danger');
  assert.equal(voucherNote({}), undefined);
});

test('client check agrees with the backend about shape and balance', { skip: !backendAvailable }, async () => {
  const { voucherProblems } = await mod('rules.js');
  const acc = (extra: object = {}) => ({ type: 'income', isGroup: false, status: 'active', cashBank: null, control: null, ...extra });
  const accounts = new Map([[ID, acc({ type: 'asset', cashBank: 'bank' })], [ID2, acc()]]);
  const cases: { rows: any[]; ok: boolean }[] = [
    { rows: [{ accountId: ID, debitMinor: '100' }, { accountId: ID2, creditMinor: '100' }], ok: true },
    { rows: [{ accountId: ID, debitMinor: '100' }, { accountId: ID2, creditMinor: '90' }], ok: false },
    { rows: [{ accountId: ID, debitMinor: '100', creditMinor: '100' }, { accountId: ID2, creditMinor: '100' }], ok: false },
    { rows: [{ accountId: ID, debitMinor: '' }, { accountId: ID2, creditMinor: '100' }], ok: false },
    { rows: [{ accountId: ID, debitMinor: '100' }], ok: false },
  ];
  for (const c of cases) {
    const mine = voucherCheck({ lines: c.rows }) === undefined;
    const body = voucherToBody({ lines: c.rows.map((r) => ({ ...r, debitMinor: r.debitMinor ? Math.round(Number(r.debitMinor) * 100) : undefined, creditMinor: r.creditMinor ? Math.round(Number(r.creditMinor) * 100) : undefined })) });
    const server = voucherProblems('receipt', body.lines, accounts).length === 0;
    assert.equal(mine, c.ok, JSON.stringify(c.rows)); assert.equal(server, c.ok, `server: ${JSON.stringify(c.rows)}`);
  }
  assert.ok(voucherCheck({ lines: [{ accountId: ID, debitMinor: '5', partyType: 'vendor' }, { accountId: ID2, creditMinor: '5' }] })?.includes('vendor'));
});

test('voucher body and edit round trip match the schema', { skip: !backendAvailable }, async () => {
  const v = await mod('validation.js');
  const body = voucherToBody({ type: 'bill', date: '2026-12-01', narration: 'Stationery bill', lines: [{ accountId: ID, debitMinor: 50000 }, { accountId: ID2, creditMinor: 50000, partyType: 'vendor', partyVendorId: ID }, { accountId: ID, debitMinor: 0, partyType: 'student' }] });
  assert.deepEqual(body.lines[1], { accountId: ID2, creditMinor: 50000, partyType: 'vendor', partyId: ID });
  assert.equal(body.lines[2].partyType, undefined, 'a party type without a person is dropped');
  body.lines.pop(); assert.deepEqual(contractIssues(v.voucherBody, body), []);
  const saved = { type: 'bill', date: '2026-12-01T00:00:00.000Z', narration: 'x', lines: [{ accountId: ID, debitMinor: 12345, creditMinor: 0 }, { accountId: ID2, debitMinor: 0, creditMinor: 12345, partyType: 'vendor', partyId: ID }] };
  const form = voucherToForm(saved);
  assert.deepEqual(form.lines.map((l: any) => [l.debitMinor, l.creditMinor, l.partyVendorId]), [['123.45', '', undefined], ['', '123.45', ID]]);
  assert.equal(form.date, '2026-12-01');
  const { type: _t, ...patch } = voucherToBody({ ...form, lines: form.lines.map((l: any) => ({ ...l, debitMinor: l.debitMinor ? Math.round(Number(l.debitMinor) * 100) : undefined, creditMinor: l.creditMinor ? Math.round(Number(l.creditMinor) * 100) : undefined })) });
  assert.deepEqual(contractIssues(v.voucherPatch, patch), []);
});

test('available actions follow the backend transitions', { skip: !backendAvailable }, async () => {
  const { canMoveVoucher, MAKER_EDITABLE } = await mod('rules.js');
  for (const status of ['draft', 'submitted', 'approved', 'posted', 'rejected', 'cancelled', 'reversed']) {
    const c = voucherCan(status);
    assert.equal(c.submit, canMoveVoucher(status, 'submitted'), `submit from ${status}`);
    assert.equal(c.approve, canMoveVoucher(status, 'approved'), `approve from ${status}`);
    assert.equal(c.post, canMoveVoucher(status, 'posted'), `post from ${status}`);
    assert.equal(c.reverse, canMoveVoucher(status, 'reversed'), `reverse from ${status}`);
    assert.equal(c.reject, canMoveVoucher(status, 'rejected'), `reject from ${status}`);
    assert.equal(c.cancel, canMoveVoucher(status, 'cancelled') && ['draft', 'rejected'].includes(status), `cancel from ${status}`);
    assert.equal(c.edit, MAKER_EDITABLE.includes(status), `edit from ${status}`);
  }
});

test('budget, account and reversal bodies match the schemas', { skip: !backendAvailable }, async () => {
  const v = await mod('validation.js');
  const b = budgetBody(ID, { [ID]: '50,000', [ID2]: '', x: '12.5' }); assert.ok(typeof b !== 'string');
  assert.deepEqual((b as any).items, [{ accountId: ID, amountMinor: 5000000 }, { accountId: 'x', amountMinor: 1250 }]);
  const ok = budgetBody(ID, { [ID]: '50000.50' }) as any; assert.deepEqual(contractIssues(v.budgetBody, ok), []);
  assert.equal(typeof budgetBody(ID, {}), 'string'); assert.equal(typeof budgetBody(ID, { [ID]: 'abc' }), 'string');
  const acc = accountToBody({ code: 'sch-1', name: 'Scholarships', type: 'expense', parentId: '', isGroup: false, cashBank: '', control: '', description: '' });
  assert.deepEqual(acc, { code: 'SCH-1', name: 'Scholarships', type: 'expense', isGroup: false });
  assert.deepEqual(contractIssues(v.accountBody, acc), []);
  assert.deepEqual(contractIssues(v.reverseBody, { date: '2026-12-02', reason: 'posted to wrong account' }), []);
  assert.deepEqual(contractIssues(v.matchBody, { voucherId: ID }), []);
  assert.deepEqual(contractIssues(v.ignoreBody, { reason: 'bank charge entered twice' }), []);
});

test('statement amounts are signed', () => { assert.equal(statementAmount({ creditMinor: 500 }), 500); assert.equal(statementAmount({ debitMinor: 700 }), -700); assert.equal(statementAmount(undefined), 0); });
