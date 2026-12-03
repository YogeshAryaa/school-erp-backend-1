import { test } from 'node:test';
import assert from 'node:assert/strict';
import { promoteBody, studentCreateBody, transferBody } from '../../src/features/people/students';
import { parseDocCodes } from '../../src/features/people/admissions';

test('a partly filled enrolment is dropped, a complete one is kept', () => {
  assert.deepEqual(studentCreateBody({ firstName: 'A', enrollment: { classId: 'c' } }), { firstName: 'A' });
  const full = { firstName: 'A', enrollment: { academicSessionId: 's', classId: 'c', sectionId: 'x' } };
  assert.deepEqual(studentCreateBody(full), full);
  assert.deepEqual(studentCreateBody({ firstName: 'A' }), { firstName: 'A' });
});

test('graduating sends only the outcome', () => {
  assert.deepEqual(promoteBody({ outcome: 'graduated', toClassId: 'x' }), { outcome: 'graduated' });
  assert.deepEqual(promoteBody({ outcome: 'promoted', toClassId: 'x' }), { outcome: 'promoted', toClassId: 'x' });
});

test('transfer keeps only the fields of the chosen type', () => {
  assert.deepEqual(transferBody({ type: 'section_change', toSectionId: 's', dateOfLeaving: '2026-01-01', tcNumber: 't' }), { type: 'section_change', toSectionId: 's' });
  assert.deepEqual(transferBody({ type: 'school_exit', dateOfLeaving: '2026-01-01', reason: 'moving', toSectionId: 's' }), { type: 'school_exit', dateOfLeaving: '2026-01-01', reason: 'moving' });
});

test('document codes are split, lower-cased and de-blanked', () => {
  assert.deepEqual(parseDocCodes('Birth_Certificate, transfer_certificate;  photo'), ['birth_certificate', 'transfer_certificate', 'photo']);
  assert.deepEqual(parseDocCodes('  '), []);
});
