import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { findRoute, loadSchema, contractIssues, backendAvailable, BACKEND } from '../helpers/backend';
import { buildBookingPayload, buildCancelPayload, buildCertificateRequest, buildCheckoutPayload, buildHomeworkText, partAmountPaise, dayName } from '../../src/features/portal/payloads';
import { paymentsAvailable, registerPaymentLauncher, launchPayment } from '../../src/features/portal/paymentLauncher';

const ID = '507f1f77bcf86cd799439011';
const mod = (m: string) => import(pathToFileURL(`${BACKEND}/src/modules/${m}/validation.js`).href);

test('portal payloads match the real backend schemas', { skip: !backendAvailable }, async () => {
  const pay = await mod('payments'); const ptm = await mod('meetings'); const portal = await mod('portal'); const casework = await mod('casework');
  const checkout = pay.checkoutBody.omit({ studentId: true }).strict();
  assert.deepEqual(contractIssues(checkout, buildCheckoutPayload([{ invoiceId: ID }, { invoiceId: ID, amountPaise: 12345.4 }])), []);
  assert.deepEqual(contractIssues(ptm.portalBookBody, buildBookingPayload(ID, ' topic ')), []);
  assert.deepEqual(contractIssues(ptm.portalBookBody, buildBookingPayload(ID, '')), []);
  assert.deepEqual(contractIssues(ptm.portalCancelBody, buildCancelPayload('')), []);
  assert.deepEqual(contractIssues(ptm.portalCancelBody, buildCancelPayload('clash')), []);
  assert.deepEqual(contractIssues(casework.portalCertRequest, buildCertificateRequest('bonafide', ' school ')), []);
  assert.deepEqual(contractIssues(casework.portalCertRequest, buildCertificateRequest('study', '')), []);
  assert.deepEqual(contractIssues(portal.hwSubmissionBody, buildHomeworkText(' answer ')), []);
  assert.equal(portal.hwSubmissionBody.safeParse(buildHomeworkText('   ')).success, false); // blank answers are blocked client-side too
});

test('portal routes used by the hand-written screens exist', { skip: !backendAvailable }, () => {
  for (const [m, p] of [['GET', '/portal/parent/children'], ['POST', '/portal/parent/children/:id/payments/checkout'], ['GET', '/portal/parent/children/:id/fee-account'], ['GET', '/portal/student/fees'], ['POST', '/portal/student/homework/:homeworkId/submissions'], ['POST', '/portal/student/homework/:homeworkId/submission/documents'], ['POST', '/portal/parent/children/:id/meetings/bookings/:bookingId/cancel']] as const) {
    assert.ok(findRoute(m, p.replace(/:\w+/g, ID)), `${m} ${p}`);
  }
});

test('part payments never exceed the balance', () => {
  assert.deepEqual(partAmountPaise('', 50000), {});
  assert.deepEqual(partAmountPaise('250.50', 50000), { paise: 25050 });
  assert.ok(partAmountPaise('501', 50000).error);
  assert.ok(partAmountPaise('0', 50000).error);
  assert.ok(partAmountPaise('abc', 50000).error);
  assert.deepEqual(partAmountPaise('1,000', 200000), { paise: 100000 });
});

test('payments are refused until a launcher is registered, and never pretend', async () => {
  assert.equal(paymentsAvailable(), false);
  await assert.rejects(() => launchPayment({ paymentId: 'p', orderId: 'o', keyId: 'k', amountPaise: 100, currency: 'INR' }, 'A'), /not enabled/);
  let called = 0; registerPaymentLauncher(async () => { called++; });
  assert.equal(paymentsAvailable(), true);
  await launchPayment({ paymentId: 'p', orderId: 'o', keyId: 'k', amountPaise: 100, currency: 'INR' }, 'A');
  assert.equal(called, 1); registerPaymentLauncher(null);
});

test('day names', () => { assert.equal(dayName(1), 'Monday'); assert.equal(dayName(0), 'Sunday'); assert.equal(dayName(undefined), '—'); });
