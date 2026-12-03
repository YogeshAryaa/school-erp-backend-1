import { describe, it, expect } from 'vitest';
import { canTransition, checklistStatus, readyForAcceptance, missingMandatory, TRANSITIONS } from '../../src/modules/admissions/rules.js';
import { dedupeKey, assertStudentCan, validatePromotion, isAgeSane, resolveStudentScope, serializeStudent } from '../../src/modules/students/rules.js';
import { detectMime, signDownloadToken, verifyDownloadToken, OWNER_PERMS } from '../../src/modules/documents/rules.js';
import { promoteBody, transferBody, createBody as studentCreate } from '../../src/modules/students/validation.js';
import { createBody as admissionCreate } from '../../src/modules/admissions/validation.js';
import { linkBody } from '../../src/modules/guardians/validation.js';
import { PERMISSION_SET } from '../../src/shared/permissions/catalogue.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';

const oid = '64b7f0c2a1b2c3d4e5f60099';

describe('admission state machine', () => {
  it('allows the intended path only', () => {
    const path = ['submitted', 'under_review', 'accepted', 'enrolling', 'enrolled'];
    for (let i = 1; i < path.length; i++) expect(canTransition(path[i - 1], path[i])).toBe(true);
  });
  it('blocks shortcuts and terminal exits', () => {
    for (const [a, b] of [['submitted', 'accepted'], ['submitted', 'enrolled'], ['rejected', 'accepted'], ['enrolled', 'withdrawn'], ['accepted', 'under_review'], ['withdrawn', 'submitted']]) expect(canTransition(a, b), `${a}->${b}`).toBe(false);
    for (const t of ['enrolled', 'rejected', 'withdrawn']) expect(TRANSITIONS[t]).toEqual([]);
  });
});

describe('document checklist', () => {
  const required = [{ code: 'birth_certificate', label: 'Birth certificate', mandatory: true }, { code: 'photo', label: 'Photo', mandatory: false }];
  it('takes the best status per code and ignores other categories', () => {
    const c = checklistStatus(required, [{ category: 'birth_certificate', status: 'rejected' }, { category: 'birth_certificate', status: 'uploaded' }, { category: 'other', status: 'verified' }]);
    expect(c.map((x) => x.status)).toEqual(['uploaded', 'missing']);
  });
  it('acceptance needs every MANDATORY document verified; optional ones do not block', () => {
    expect(readyForAcceptance(checklistStatus(required, [{ category: 'birth_certificate', status: 'uploaded' }]))).toBe(false);
    const ok = checklistStatus(required, [{ category: 'birth_certificate', status: 'verified' }]);
    expect(readyForAcceptance(ok)).toBe(true);
    expect(missingMandatory(checklistStatus(required, []))).toEqual(['birth_certificate']);
  });
  it('an empty checklist is trivially ready', () => expect(readyForAcceptance([])).toBe(true));
});

describe('student rules', () => {
  it('dedupe key ignores case/spacing but not date of birth', () => {
    const a = dedupeKey({ firstName: ' Asha ', lastName: 'VERMA', dateOfBirth: new Date('2015-05-05') });
    expect(a).toBe(dedupeKey({ firstName: 'asha', lastName: 'Verma', dateOfBirth: new Date('2015-05-05') }));
    expect(a).not.toBe(dedupeKey({ firstName: 'Asha', lastName: 'Verma', dateOfBirth: new Date('2015-05-06') }));
  });
  it('only active students can move through the lifecycle', () => {
    expect(() => assertStudentCan('active', 'promote')).not.toThrow();
    for (const st of ['withdrawn', 'transferred', 'graduated', 'archived']) for (const act of ['enroll', 'promote', 'withdraw', 'school_exit']) expect(() => assertStudentCan(st, act), `${st}:${act}`).toThrow();
    expect(() => assertStudentCan('withdrawn', 'archive')).not.toThrow();
    expect(() => assertStudentCan('active', 'archive')).toThrow(); // must exit first so no enrollment is orphaned
    expect(() => assertStudentCan('archived', 'archive')).toThrow();
  });
  it('promotion rules: next grade, same grade for repeat, graduate only from 12', () => {
    expect(() => validatePromotion({ currentGrade: 4, targetGrade: 5, outcome: 'promoted' })).not.toThrow();
    expect(() => validatePromotion({ currentGrade: 4, targetGrade: 6, outcome: 'promoted' })).toThrow();
    expect(() => validatePromotion({ currentGrade: 4, targetGrade: 3, outcome: 'promoted' })).toThrow();
    expect(() => validatePromotion({ currentGrade: 4, targetGrade: 4, outcome: 'repeated' })).not.toThrow();
    expect(() => validatePromotion({ currentGrade: 4, targetGrade: 5, outcome: 'repeated' })).toThrow();
    expect(() => validatePromotion({ currentGrade: 12, outcome: 'graduated' })).not.toThrow();
    expect(() => validatePromotion({ currentGrade: 11, outcome: 'graduated' })).toThrow();
    expect(() => validatePromotion({ currentGrade: 4, outcome: 'promoted' })).toThrow();
  });
  it('age sanity', () => { expect(isAgeSane('2015-01-01', new Date('2026-10-01'))).toBe(true); expect(isAgeSane('2026-01-01', new Date('2026-10-01'))).toBe(false); expect(isAgeSane('1960-01-01')).toBe(false); });
  it('scope: only school-wide grants see students; narrower scopes deny by default', () => {
    expect(resolveStudentScope([{ scope: { type: 'school' } }])).toBe('all');
    for (const t of ['assigned_classes', 'own_records', 'linked_children', 'section']) expect(resolveStudentScope([{ scope: { type: t } }])).toBe('none');
    expect(resolveStudentScope([])).toBe('none');
  });
  it('serialisation never exposes medical data or the dedupe key', () => {
    const o = serializeStudent({ firstName: 'A', medicalAlert: { note: 'secret' }, dedupeKey: 'x' });
    expect(o).toEqual({ firstName: 'A', hasPhoto: false });
  });
  it('serialisation tells the frontend whether a photo exists without exposing the internal picture id', () => {
    expect(serializeStudent({ firstName: 'A', photoMediaId: '64b7f0c2a1b2c3d4e5f60aa1' })).toEqual({ firstName: 'A', hasPhoto: true });
  });
});

describe('documents: content sniffing and signed links', () => {
  it('detects PDF/JPEG/PNG by bytes and rejects everything else', () => {
    expect(detectMime(Buffer.from('%PDF-1.7 ...'))).toBe('application/pdf');
    expect(detectMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe('image/jpeg');
    expect(detectMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(detectMime(Buffer.from('MZ\x90\x00 an exe renamed .pdf'))).toBeNull();
    expect(detectMime(Buffer.from('<html><script>alert(1)</script>'))).toBeNull();
    expect(detectMime(Buffer.alloc(2))).toBeNull();
  });
  it('signed token round-trips, expires, and rejects tampering', () => {
    const { token } = signDownloadToken({ documentId: oid, schoolId: oid }, 60, 1000);
    expect(verifyDownloadToken(token, 1000 + 59_000)).toEqual({ documentId: oid, schoolId: oid });
    expect(verifyDownloadToken(token, 1000 + 61_000)).toBeNull();
    const [p, sig] = token.split('.');
    const forged = Buffer.from(JSON.stringify({ d: 'other', s: oid, e: 9e15 })).toString('base64url');
    expect(verifyDownloadToken(`${forged}.${sig}`, 2000)).toBeNull();
    expect(verifyDownloadToken(`${p}.${sig.slice(0, -2)}xx`, 2000)).toBeNull();
    for (const bad of ['', 'abc', 'a.b.c', null, undefined, 'x'.repeat(500)]) expect(verifyDownloadToken(bad)).toBeNull();
  });
  it('owner permission map references real catalogue codes', () => {
    for (const perms of Object.values(OWNER_PERMS)) for (const c of Object.values(perms)) expect(PERMISSION_SET.has(c), c).toBe(true);
  });
});

describe('request schemas', () => {
  it('promotion/transfer are discriminated and strict', () => {
    expect(promoteBody.safeParse({ outcome: 'graduated' }).success).toBe(true);
    expect(promoteBody.safeParse({ outcome: 'promoted' }).success).toBe(false);
    expect(promoteBody.safeParse({ outcome: 'graduated', toClassId: oid }).success).toBe(false);
    expect(promoteBody.safeParse({ outcome: 'promoted', toAcademicSessionId: oid, toClassId: oid, toSectionId: oid }).success).toBe(true);
    expect(transferBody.safeParse({ type: 'school_exit', dateOfLeaving: '2026-10-01' }).success).toBe(false); // reason required
    expect(transferBody.safeParse({ type: 'section_change', toSectionId: oid }).success).toBe(true);
  });
  it('student/admission/guardian creation reject mass assignment and bad shapes', () => {
    const base = { firstName: 'A', lastName: 'B', dateOfBirth: '2015-05-05', gender: 'female' };
    expect(studentCreate.safeParse(base).success).toBe(true);
    expect(studentCreate.safeParse({ ...base, status: 'graduated' }).success).toBe(false);
    expect(studentCreate.safeParse({ ...base, admissionNumber: 'ADM-1' }).success).toBe(false);
    const app = { academicSessionId: oid, requestedClassId: oid, applicant: base, guardians: [{ firstName: 'P', relationship: 'father', phone: '9876543210' }] };
    expect(admissionCreate.safeParse(app).success).toBe(true);
    expect(admissionCreate.safeParse({ ...app, guardians: [] }).success).toBe(false);
    expect(admissionCreate.safeParse({ ...app, status: 'accepted' }).success).toBe(false);
    expect(linkBody.safeParse({ relationship: 'father' }).success).toBe(false);
    expect(linkBody.safeParse({ relationship: 'father', guardianId: oid, guardian: { firstName: 'x', phone: '9876543210' } }).success).toBe(false);
  });
});

describe('role templates after Phase D', () => {
  const by = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, r]));
  it('restricted student capabilities are not part of School Admin or Principal defaults', () => {
    for (const k of ['SCHOOL_ADMIN', 'PRINCIPAL']) for (const c of ['students.medical.read', 'students.medical.update', 'student_documents.read_restricted']) expect(by[k].permissions, `${k}:${c}`).not.toContain(c);
  });
  it('only the Nurse holds medical access by default', () => {
    expect(ROLE_TEMPLATES.filter((r) => r.permissions.includes('students.medical.read')).map((r) => r.key)).toEqual(['NURSE']);
  });
  it('gate guards, drivers and accountants have no student document or admission access', () => {
    for (const k of ['GATE_GUARD', 'BUS_DRIVER', 'ACCOUNTANT', 'HOUSEKEEPING_WORKER']) expect(by[k].permissions.some((p) => /^(student_documents|admissions|students\.(update|create|medical|promote))/.test(p)), k).toBe(false);
  });
  it('admission clerk can create but not accept/reject/enroll', () => {
    const c = by.OFFICE_MANAGER.permissions;
    expect(c).toContain('admissions.create');
    for (const p of ['admissions.accept', 'admissions.reject', 'admissions.enroll', 'admissions.review']) expect(c).not.toContain(p);
  });
});
