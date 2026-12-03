import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { contractIssues, backendAvailable, BACKEND } from '../helpers/backend';
import { buildCorrectionPayload, buildMarkPayload, buildOpenSessionPayload, countMarked, unmarkedIds } from '../../src/features/learning/attendancePayloads';
import { buildDecisionPayload, buildMarksPayload, buildResultCorrection, buildReviewPayload, marksProblem } from '../../src/features/learning/examPayloads';
import { buildFeedbackPayload } from '../../src/features/learning/homework';

const A = '507f1f77bcf86cd799439011'; const B = '507f1f77bcf86cd799439012';
const mod = (m: string) => import(pathToFileURL(`${BACKEND}/src/modules/${m}/validation.js`).href);

test('attendance payloads satisfy the backend schemas', { skip: !backendAvailable }, async () => {
  const v = await mod('attendance');
  assert.deepEqual(contractIssues(v.sessionBody, buildOpenSessionPayload(A, '')), []);
  assert.deepEqual(contractIssues(v.sessionBody, buildOpenSessionPayload(A, '2026-04-15')), []);
  const marks = { [A]: { status: 'late' as const, arrivalTime: '09:15', remarks: ' bus ' }, [B]: { status: 'absent' as const, arrivalTime: '09:00' } };
  const body = buildMarkPayload([A, B], marks);
  assert.deepEqual(contractIssues(v.markBody, body), []);
  assert.equal(v.markBody.safeParse(body).success, true);
  assert.equal((body.records[1] as any).arrivalTime, undefined, 'arrival time only for present/late');
  assert.deepEqual(contractIssues(v.correctionBody, buildCorrectionPayload({ status: 'present' }, ' forgot to mark ')), []);
  assert.equal(countMarked([A, B], { [A]: { status: 'present' } }), 1);
  assert.deepEqual(unmarkedIds([A, B], { [A]: { status: 'present' } }), [B]);
});

test('exam and homework payloads satisfy the backend schemas', { skip: !backendAvailable }, async () => {
  const ex = await mod('examinations'); const hw = await mod('homework');
  const body = buildMarksPayload([A, B], { [A]: { status: 'present', marks: '42.5' }, [B]: { status: 'absent', marks: '9' } });
  assert.equal(ex.marksBody.safeParse(body).success, true);
  assert.deepEqual(contractIssues(ex.marksBody, body), []);
  assert.equal((body.entries[1] as any).marks, undefined, 'marks are not sent for absent students');
  assert.equal(ex.reviewBody.safeParse(buildReviewPayload('approve', '')).success, true);
  assert.equal(ex.reviewBody.safeParse(buildReviewPayload('return', '')).success, false, 'returning needs a note (the screen blocks this first)');
  assert.equal(ex.reviewBody.safeParse(buildReviewPayload('return', 'recheck Q3')).success, true);
  assert.equal(ex.correctionBody.safeParse(buildResultCorrection(A, 'present', '38', 'marks were misread')).success, true);
  assert.equal(ex.decisionBody.safeParse(buildDecisionPayload('')).success, true);
  assert.equal(hw.feedbackBody.safeParse(buildFeedbackPayload('Good work', '8')).success, true);
  assert.equal(hw.feedbackBody.safeParse(buildFeedbackPayload('Good work', '')).success, true);
});

test('marks validation mirrors the paper maximum', () => {
  assert.equal(marksProblem({ status: 'present', marks: '51' }, 50), 'Maximum is 50');
  assert.equal(marksProblem({ status: 'present', marks: '' }, 50), 'Enter marks');
  assert.equal(marksProblem({ status: 'present', marks: '-1' }, 50), 'Invalid marks');
  assert.equal(marksProblem({ status: 'absent' }, 50), undefined);
  assert.equal(marksProblem(undefined, 50), 'Not marked');
});
