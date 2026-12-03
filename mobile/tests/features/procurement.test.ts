import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { BACKEND, backendAvailable, contractIssues } from '../helpers/backend';
import { canDecide, heldLevel, invoiceBody, invoiceProblem, invoiceRowsFor, lineTotals, orderBody, orderProblem, receiptBody, receiptProblem, receiptRowsFor, rowsFromRequisition, rupeeText, sumLines, vendorToBody, wholeNumber } from '../../src/features/ledger/procurementLogic';

const ID = '507f1f77bcf86cd799439011';
const rules = () => import(pathToFileURL(`${BACKEND}/src/modules/procurement/rules.js`).href);
const val = () => import(pathToFileURL(`${BACKEND}/src/modules/procurement/validation.js`).href);

test('rupee and quantity text parse strictly', () => {
  assert.equal(rupeeText('1,250.50'), 125050); assert.equal(rupeeText('₹ 10'), 1000); assert.equal(rupeeText('0.5'), 50); assert.equal(rupeeText('12.345'), undefined); assert.equal(rupeeText('abc'), undefined); assert.equal(rupeeText(''), undefined);
  assert.equal(wholeNumber('1,200'), 1200); assert.equal(wholeNumber('2.5'), undefined); assert.equal(wholeNumber('-1'), undefined);
});

test('line and order totals use the backend arithmetic', { skip: !backendAvailable }, async () => {
  const { priceLines } = await rules();
  for (const [q, p, bp] of [[3, 12345, 1800], [1, 99, 500], [7, 1, 1200], [10, 33333, 2800], [2, 5000, 0]] as const) {
    const a = priceLines([{ quantity: q, unitPriceMinor: p, taxBp: bp }]); const b = lineTotals(q, p, bp);
    assert.deepEqual([b.amountMinor, b.taxMinor, b.totalMinor], [a.subtotalMinor, a.taxMinor, a.totalMinor], `${q}x${p}@${bp}`);
  }
  assert.equal(sumLines([{ quantity: 3, unitPriceMinor: 12345, taxBp: 1800 }, { quantity: 1, unitPriceMinor: 99, taxBp: 500 }]), priceLines([{ quantity: 3, unitPriceMinor: 12345, taxBp: 1800 }, { quantity: 1, unitPriceMinor: 99, taxBp: 500 }]).totalMinor);
});

test('purchase order body copies the request and matches the schema', { skip: !backendAvailable }, async () => {
  const { orderBody: schema } = await val();
  const rows = rowsFromRequisition([{ itemId: ID, description: 'Projector', unit: 'nos', quantity: 2, estimatedUnitPriceMinor: 4500000 }, { description: 'Cable', unit: 'm', quantity: 50, estimatedUnitPriceMinor: 1250 }]);
  assert.deepEqual(rows[0], { itemId: ID, description: 'Projector', unit: 'nos', quantity: '2', price: '45000.00', taxBp: '0' });
  rows[0].taxBp = '1800'; rows[1].assetCategory = 'Electronics'; rows[1].usefulLifeMonths = '36';
  const body = orderBody({ requisitionId: ID, vendorId: ID, expectedDate: '2026-12-20', terms: ' net 30 ', rows });
  assert.deepEqual(contractIssues(schema, body), []);
  assert.equal(body.lines[0].unitPriceMinor, 4500000); assert.equal(body.lines[0].taxBp, 1800);
  assert.ok(orderProblem({ requisitionId: ID, vendorId: '', rows })); assert.ok(orderProblem({ requisitionId: ID, vendorId: ID, rows: [] })); assert.ok(orderProblem({ requisitionId: ID, vendorId: ID, rows: [{ ...rows[0], quantity: '0' }] }));
  assert.ok(orderProblem({ requisitionId: ID, vendorId: ID, rows: [{ ...rows[1], usefulLifeMonths: '' }] }));
  assert.equal(orderProblem({ requisitionId: ID, vendorId: ID, rows }), undefined);
});

const po = [{ lineNo: 1, description: 'A', unit: 'nos', quantity: 10, remainingQty: 6, acceptedQty: 4, billedQty: 1, unitPriceMinor: 5000, taxBp: 1800 }, { lineNo: 2, description: 'B', unit: 'nos', quantity: 5, remainingQty: 0, acceptedQty: 5, billedQty: 5, unitPriceMinor: 100, taxBp: 0 }];

test('receipt problems and body agree with the backend rules and schema', { skip: !backendAvailable }, async () => {
  const { grnProblems } = await rules(); const { grnBody } = await val();
  assert.deepEqual(receiptRowsFor(po).map((r) => r.poLineNo), [1]);
  const cases: [string, string, string][] = [['6', '0', ''], ['6', '2', 'damaged'], ['7', '0', ''], ['3', '4', 'x'], ['3', '1', ''], ['0', '0', ''], ['2', '2', 'wrong item']];
  for (const [received, rejected, reason] of cases) {
    const rows = [{ poLineNo: 1, received, rejected, reason }];
    const mine = receiptProblem(po, rows, '2026-12-01');
    const body = receiptBody({ purchaseOrderId: ID, receivedDate: '2026-12-01', rows });
    const server = body.lines.length ? grnProblems(po, body.lines) : ['nothing'];
    assert.equal(mine === undefined, server.length === 0, `${received}/${rejected}/${reason}: mine=${mine} server=${JSON.stringify(server)}`);
    if (!server.length) assert.deepEqual(contractIssues(grnBody, { ...body, receivedDate: '2026-12-01' }), []);
  }
  assert.ok(receiptProblem(po, [{ poLineNo: 1, received: '', rejected: '', reason: '' }], '2026-12-01')); assert.ok(receiptProblem(po, [{ poLineNo: 1, received: '1', rejected: '', reason: '' }], ''));
  assert.equal(receiptBody({ purchaseOrderId: ID, receivedDate: '2026-12-01', rows: [{ poLineNo: 1, received: '5', rejected: '2', reason: 'dented' }] }).lines[0].acceptedQty, 3);
});

test('invoice rows start from what can be billed, and the body matches schema and a clean match', { skip: !backendAvailable }, async () => {
  const { threeWayMatch } = await rules(); const { invoiceBody: schema } = await val();
  const rows = invoiceRowsFor(po); assert.deepEqual(rows, [{ poLineNo: 1, quantity: '3', price: '50.00', taxBp: '1800' }]);
  const declared = ((3 * 5000 + Math.floor((3 * 5000 * 1800 + 5000) / 10000)) / 100).toFixed(2);
  const input = { purchaseOrderId: ID, number: ' INV-7 ', invoiceDate: '2026-12-02', declared, rows };
  assert.equal(invoiceProblem(input), undefined);
  const body = invoiceBody(input);
  assert.deepEqual(contractIssues(schema, body), []);
  assert.equal(body.vendorInvoiceNumber, 'INV-7');
  const m = threeWayMatch(po.map((l) => ({ ...l })), body, { priceToleranceBp: 0, totalToleranceMinor: 100 });
  assert.equal(m.result, 'matched', JSON.stringify(m.issues));
  const over = threeWayMatch(po.map((l) => ({ ...l })), { ...body, lines: [{ ...body.lines[0], quantity: 4 }] }, { priceToleranceBp: 0, totalToleranceMinor: 100 });
  assert.ok(over.issues.some((i: any) => i.kind === 'quantity') && !over.overridable);
  assert.ok(invoiceProblem({ ...input, number: ' ' })); assert.ok(invoiceProblem({ ...input, declared: '12.345' })); assert.ok(invoiceProblem({ ...input, rows: [{ ...rows[0], quantity: '' }] }));
});

test('approval level helpers follow the backend', { skip: !backendAvailable }, async () => {
  const { heldLevel: serverHeld, approvalBlock } = await rules();
  const sets = [[], ['procurement.approvals.level1'], ['procurement.approvals.level2'], ['procurement.approvals.level3', 'procurement.approvals.level1']];
  for (const s of sets) assert.equal(heldLevel((c) => s.includes(c)), serverHeld(new Set(s)));
  for (const held of [0, 1, 2, 3] as const) for (const required of [1, 2, 3]) for (const maker of ['me', 'other']) {
    const blocked = approvalBlock({ held, required, makerId: maker, actorId: 'me' });
    assert.equal(canDecide({ status: 'submitted', requiredLevel: required, createdBy: maker }, held, 'me'), blocked === null, `held ${held} req ${required} maker ${maker}`);
  }
  assert.equal(canDecide({ status: 'approved', requiredLevel: 1, createdBy: 'x' }, 3, 'me'), false);
});

test('vendor, requisition, status and payment bodies match the schemas', { skip: !backendAvailable }, async () => {
  const v = await val();
  const body = vendorToBody({ name: 'Acme', gstin: '29abcde1234f1z5', pan: 'abcde1234f', paymentTermsDays: 30, contactName: 'Ravi', contactPhone: '9876543210', 'address': { city: 'Pune' }, bank: { accountName: 'Acme', accountNumber: '123456789', ifsc: 'hdfc0001234' } });
  assert.equal(body.gstin, '29ABCDE1234F1Z5'); assert.equal(body.bank.ifsc, 'HDFC0001234'); assert.equal(body.contacts[0].name, 'Ravi'); assert.equal(body.contactName, undefined);
  assert.deepEqual(contractIssues(v.vendorBody, body), []);
  assert.deepEqual(contractIssues(v.vendorPatch, { name: 'Acme 2', status: 'inactive' }), []);
  assert.deepEqual(contractIssues(v.requisitionBody, { purpose: 'Projectors for labs', requiredBy: '2026-12-30', items: [{ description: 'Projector', quantity: 2, unit: 'nos', estimatedUnitPriceMinor: 4500000 }], submit: true }), []);
  assert.deepEqual(contractIssues(v.payBody, { reference: 'UTR123', mode: 'bank' }), []);
  assert.deepEqual(contractIssues(v.issueBody, { sentTo: ['a@b.com'] }), []);
  assert.deepEqual(contractIssues(v.approveInvoiceBody, { overrideReason: 'price rose, vendor confirmed' }), []);
});
