import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checklistBody, nextSteps, requiredLeft, scheduleToBody } from '../../src/features/operations/taskLogic';
import { minutesText, timeOf } from '../../src/features/operations/checkin';

test('checklist body targets one item', () => assert.deepEqual(checklistBody(2, true), { items: [{ index: 2, done: true }] }));

test('task steps follow the status', () => {
  assert.equal(nextSteps({ status: 'open', assigneeStaffId: null }).claim, true);
  assert.equal(nextSteps({ status: 'open', assigneeStaffId: 'x' }).start, true);
  assert.equal(nextSteps({ status: 'paused' }).resume, true);
  assert.equal(nextSteps({ status: 'completed' }).complete, false);
  assert.equal(nextSteps({ status: 'verified' }).evidence, false);
});

test('completion is blocked by required items and missing evidence', () => {
  const t = { status: 'in_progress', checklist: [{ label: 'a', required: true, done: false }, { label: 'b', required: false, done: false }] };
  assert.equal(requiredLeft(t), 1);
  assert.match(nextSteps(t).completeBlockedBy ?? '', /1 required/);
  const ok = { status: 'in_progress', checklist: [{ required: true, done: true }], evidenceRequired: true };
  assert.match(nextSteps(ok, 0).completeBlockedBy ?? '', /evidence/);
  assert.equal(nextSteps(ok, 1).completeBlockedBy, undefined);
});

test('schedule body turns weekdays into numbers and drops irrelevant fields', () => {
  const w = scheduleToBody({ title: 'x', recurrence: { freq: 'weekly', interval: 1, weekdays: ['1', '3'], dayOfMonth: 5, timeOfDay: '08:00' } });
  assert.deepEqual(w.recurrence, { freq: 'weekly', interval: 1, weekdays: [1, 3], timeOfDay: '08:00' });
  const m = scheduleToBody({ recurrence: { freq: 'monthly', weekdays: ['1'], dayOfMonth: 5, timeOfDay: '08:00' } });
  assert.deepEqual(m.recurrence, { freq: 'monthly', dayOfMonth: 5, timeOfDay: '08:00' });
});

test('time helpers tolerate bad input', () => {
  assert.equal(timeOf(undefined), '—'); assert.equal(timeOf('nope'), '—');
  assert.equal(minutesText(125), '2h 5m'); assert.equal(minutesText(null), '—');
});

import { bookToBody, returnToBody, splitList } from '../../src/features/operations/library';
import { completeToBody, needsReason } from '../../src/features/operations/facilities';

test('book form text becomes the arrays the API wants', () => {
  assert.deepEqual(splitList('A, B ;C\n'), ['A', 'B', 'C']);
  assert.deepEqual(bookToBody({ title: 'T', authors: 'Ann, Bob', copies: 'B-1 B-2,B-3' }), { title: 'T', authors: ['Ann', 'Bob'], copies: ['B-1', 'B-2', 'B-3'] });
  assert.deepEqual(bookToBody({ title: 'T', authors: '', copies: '' }), { title: 'T' });
});

test('a damage charge is sent only for damaged returns', () => {
  assert.deepEqual(returnToBody({ condition: 'good', damageFineMinor: 500, note: 'ok' }), { condition: 'good', note: 'ok' });
  assert.deepEqual(returnToBody({ condition: 'damaged', damageFineMinor: 0 }), { condition: 'damaged', damageFineMinor: 0 });
});

test('work order completion drops empty material lines', () => {
  assert.deepEqual(completeToBody({ completionNotes: 'done', materialsUsed: [{ itemId: '', quantity: 2 }, { itemId: 'a', quantity: 0 }] }), { completionNotes: 'done' });
  assert.deepEqual(completeToBody({ completionNotes: 'done', materialsUsed: [{ itemId: 'a', quantity: 2 }] }).materialsUsed, [{ itemId: 'a', quantity: 2 }]);
  assert.equal(needsReason('write_off'), true); assert.equal(needsReason('receive'), false);
});
