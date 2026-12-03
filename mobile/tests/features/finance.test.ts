import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { contractIssues, backendAvailable, BACKEND } from '../helpers/backend';
import { allocate, amountProblem, buildManualPayment, referenceProblem } from '../../src/features/finance/collectPayloads';
import { receiptText } from '../../src/features/finance/receipt';

const ID = '507f1f77bcf86cd799439011';
const mod = (m: string) => import(pathToFileURL(`${BACKEND}/src/modules/${m}/validation.js`).href);

test('allocate spreads over invoices in order and keeps the rest as advance', () => {
  assert.deepEqual(allocate(15000, [{ id: 'a', balancePaise: 10000 }, { id: 'b', balancePaise: 10000 }]), [{ invoiceId: 'a', amountPaise: 10000 }, { invoiceId: 'b', amountPaise: 5000 }]);
  assert.deepEqual(allocate(5000, [{ id: 'a', balancePaise: 10000 }]), [{ invoiceId: 'a', amountPaise: 5000 }]);
  assert.deepEqual(allocate(30000, [{ id: 'a', balancePaise: 10000 }]), [{ invoiceId: 'a', amountPaise: 10000 }]);
  assert.deepEqual(allocate(0, [{ id: 'a', balancePaise: 10000 }]), []);
  assert.deepEqual(allocate(100, []), []);
});

test('amountProblem validates and converts rupees to paise', () => {
  assert.deepEqual(amountProblem('1,250.50'), { paise: 125050 });
  assert.ok(amountProblem('').error);
  assert.ok(amountProblem('0').error);
  assert.ok(amountProblem('-5').error);
  assert.ok(amountProblem('abc').error);
  assert.ok(amountProblem('99999999999').error);
});

test('reference is required for non-cash methods', () => {
  assert.ok(referenceProblem('cheque', ''));
  assert.ok(referenceProblem('upi_offline', 'ab'));
  assert.equal(referenceProblem('cheque', '123456'), undefined);
  assert.equal(referenceProblem('cash', ''), undefined);
});

test('manual payment body matches the real backend schema', { skip: !backendAvailable }, async () => {
  const pay = await mod('payments');
  const inv = [{ id: ID, balancePaise: 5000 }];
  const full = buildManualPayment({ studentId: ID, method: 'cheque', amountPaise: 8000, reference: ' CHQ123 ', receivedOn: '2026-04-01', note: ' ok ', invoices: inv });
  assert.deepEqual(contractIssues(pay.manualBody, full), []);
  assert.equal(full.reference, 'CHQ123');
  const bare = buildManualPayment({ studentId: ID, method: 'cash', amountPaise: 8000, reference: '', receivedOn: '', note: '', invoices: [] });
  assert.deepEqual(contractIssues(pay.manualBody, bare), []);
  assert.equal('allocations' in bare, false);
  assert.equal('reference' in bare, false);
});

test('receipt text is complete and has no PDF assumptions', () => {
  const t = receiptText({ receiptNumber: 'R-1', school: { name: 'Demo School' }, student: { name: 'Asha', admissionNumber: 'A1' }, method: 'upi_offline', reference: 'UTR9', amountPaise: 150000, receivedOn: '2026-04-01', allocations: [{ label: 'Term 1', amountPaise: 100000 }], unallocatedPaise: 50000 });
  assert.match(t, /Demo School/); assert.match(t, /R-1/); assert.match(t, /Asha \(A1\)/); assert.match(t, /UTR9/); assert.match(t, /Term 1/); assert.match(t, /Advance/);
  assert.doesNotMatch(receiptText({ amountPaise: 100 }), /Refunded/);
});
