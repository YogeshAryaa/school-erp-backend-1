import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { BACKEND, backendAvailable, contractIssues } from '../helpers/backend';
import { buildReleasePayload, methodFor, newEventKey, receiverProblem } from '../../src/features/fieldops/gateLogic';
import { visitorToBody } from '../../src/features/fieldops/security';

const ID = '507f1f77bcf86cd799439011';

test('verification method follows the receiver type, never OTP', () => {
  assert.equal(methodFor({ type: 'authorized_pickup', pickupAuthorizationId: ID }), 'authorized_list_match');
  assert.equal(methodFor({ type: 'guardian', guardianId: ID }), 'guardian_known');
  assert.equal(methodFor({ type: 'other', personName: 'X' }), undefined);
});

test('receiver must be chosen, and an unlisted person needs a name', () => {
  assert.ok(receiverProblem(null));
  assert.ok(receiverProblem({ type: 'other', personName: ' ' }));
  assert.equal(receiverProblem({ type: 'other', personName: 'Raj' }), undefined);
});

test('event keys are unique and match the server pattern', () => {
  const a = newEventKey(); const b = newEventKey();
  assert.notEqual(a, b); assert.match(a, /^[A-Za-z0-9_-]{8,64}$/);
});

test('release payloads match the real backend schema', { skip: !backendAvailable }, async () => {
  const { releaseBody } = await import(pathToFileURL(`${BACKEND}/src/modules/security/validation.js`).href);
  const key = newEventKey();
  for (const receiver of [{ type: 'authorized_pickup' as const, pickupAuthorizationId: ID }, { type: 'guardian' as const, guardianId: ID }, { type: 'other' as const, personName: ' Raj ' }]) {
    const p = buildReleasePayload({ studentId: ID, receiver, note: ' hi ', eventKey: key });
    assert.deepEqual(contractIssues(releaseBody, p), [], JSON.stringify(p));
  }
  assert.equal((buildReleasePayload({ studentId: ID, receiver: { type: 'other', personName: ' Raj ' }, eventKey: key }).receiver as any).personName, 'Raj');
});

test('a walk-in keeps its ID type, an expected visitor does not send one', () => {
  assert.deepEqual(visitorToBody({ visitorName: 'A', checkInNow: true, idType: 'aadhaar' }), { visitorName: 'A', checkInNow: true, idType: 'aadhaar' });
  assert.deepEqual(visitorToBody({ visitorName: 'A', checkInNow: false, idType: 'aadhaar' }), { visitorName: 'A' });
});
