import { describe, it, expect } from 'vitest';
import { canTransition, validatePublishedEdit, dueState, submissionVerdict, feedbackProblem, submissionState } from '../../src/modules/homework/rules.js';
import { renderTemplate, TEMPLATES, nextAttemptAfter, BACKOFF_MINUTES, MAX_ATTEMPTS } from '../../src/modules/notifications/templates.js';
import { channelsFor } from '../../src/modules/notifications/service.js';
import { audiencePlan, preview, canTransition as annCan, isEditable } from '../../src/modules/announcements/rules.js';
import { isDue } from '../../src/jobs/runner.js';
import { linkAllows } from '../../src/modules/portal/access.js';
import * as hwVal from '../../src/modules/homework/validation.js';
import * as annVal from '../../src/modules/announcements/validation.js';
import * as portalVal from '../../src/modules/portal/validation.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { PERMISSION_SET } from '../../src/shared/permissions/catalogue.js';

const oid = '64b7f0c2a1b2c3d4e5f60099';
const by = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, r]));
const d = (s) => new Date(s);

describe('homework rules', () => {
  it('state machine', () => {
    expect(canTransition('draft', 'published')).toBe(true); expect(canTransition('published', 'closed')).toBe(true); expect(canTransition('draft', 'archived')).toBe(true);
    for (const [a, b] of [['draft', 'closed'], ['published', 'draft'], ['closed', 'published'], ['archived', 'published'], ['published', 'archived']]) expect(canTransition(a, b), `${a}->${b}`).toBe(false);
  });
  it('published homework can only get a better description or a later due date', () => {
    const cur = { dueAt: d('2026-11-10T10:00:00Z') };
    expect(validatePublishedEdit(cur, { description: 'More detail' })).toBeNull();
    expect(validatePublishedEdit(cur, { dueAt: d('2026-11-12T10:00:00Z') })).toBeNull();
    expect(validatePublishedEdit(cur, { dueAt: d('2026-11-09T10:00:00Z') })).toMatch(/extended/);
    expect(validatePublishedEdit(cur, { title: 'New title' })).toMatch(/title/);
    expect(validatePublishedEdit(cur, { maxMarks: 50, allowLate: false })).toMatch(/maxMarks, allowLate/);
  });
  it('due state', () => {
    const now = d('2026-11-01T10:00:00Z');
    expect(dueState({ status: 'draft' }, now)).toBe('draft');
    expect(dueState({ status: 'published', dueAt: d('2026-11-05T10:00:00Z') }, now)).toBe('upcoming');
    expect(dueState({ status: 'published', dueAt: d('2026-11-02T09:00:00Z') }, now)).toBe('due_soon');
    expect(dueState({ status: 'published', dueAt: d('2026-10-31T10:00:00Z') }, now)).toBe('overdue');
    expect(dueState({ status: 'closed', dueAt: d('2026-10-31T10:00:00Z') }, now)).toBe('closed');
  });
  const hw = (o = {}) => ({ status: 'published', dueAt: d('2026-11-10T10:00:00Z'), allowLate: true, ...o });
  it('submission verdicts: on time, late (allowed / not), closed, already graded', () => {
    const before = d('2026-11-09T10:00:00Z'); const after = d('2026-11-11T10:00:00Z');
    expect(submissionVerdict({ homework: hw(), now: before })).toEqual({ ok: true, late: false });
    expect(submissionVerdict({ homework: hw(), now: after })).toEqual({ ok: true, late: true });
    expect(submissionVerdict({ homework: hw({ allowLate: false }), now: after })).toMatchObject({ ok: false, code: 'SUBMISSION_CLOSED' });
    expect(submissionVerdict({ homework: hw(), now: after, lateAllowed: false })).toMatchObject({ ok: false, code: 'SUBMISSION_CLOSED' });
    expect(submissionVerdict({ homework: hw({ status: 'closed' }), now: before })).toMatchObject({ code: 'HOMEWORK_NOT_OPEN' });
    expect(submissionVerdict({ homework: hw({ status: 'draft' }), now: before })).toMatchObject({ code: 'HOMEWORK_NOT_OPEN' });
    expect(submissionVerdict({ homework: hw(), existing: { status: 'graded' }, now: before })).toMatchObject({ code: 'ALREADY_GRADED' });
  });
  it('feedback marks', () => {
    expect(feedbackProblem({ marks: 8 }, 10)).toBeNull(); expect(feedbackProblem({}, null)).toBeNull();
    expect(feedbackProblem({ marks: 11 }, 10)).toMatch(/exceed/); expect(feedbackProblem({ marks: 5 }, null)).toMatch(/no marks/); expect(feedbackProblem({ marks: 5.123 }, 10)).toMatch(/decimal/);
    expect(['missing', 'submitted', 'late', 'graded']).toEqual([undefined, { status: 'submitted' }, { status: 'submitted', late: true }, { status: 'graded', late: true }].map(submissionState));
  });
});

describe('notification templates (English + Hindi) and retry policy', () => {
  it('renders both languages and falls back to English', () => {
    expect(renderTemplate('homework_published', 'en', { subject: 'Maths' })).toEqual({ subject: 'New homework: Maths', body: 'New homework has been posted. Open the app to view it.' });
    expect(renderTemplate('homework_published', 'hi', { subject: 'गणित' }).subject).toBe('नया गृहकार्य: गणित');
    expect(renderTemplate('results_published', 'fr').subject).toBe('Results published');
    expect(() => renderTemplate('nope', 'en')).toThrow();
  });
  it('every template exists in both languages with non-empty text', () => {
    for (const [key, t] of Object.entries(TEMPLATES)) for (const lang of ['en', 'hi']) { expect(t[lang]?.subject, `${key}.${lang}`).toBeTruthy(); expect(t[lang]?.body, `${key}.${lang}`).toBeTruthy(); }
    expect(renderTemplate('payment_received', 'hi', {}).body).toMatch(/[\u0900-\u097F]/);
  });
  it('sensitive data cannot leak through templates: unknown variables are dropped, values are single-line and bounded', () => {
    const r = renderTemplate('homework_published', 'en', { subject: 'Maths\r\nBcc: attacker@x.com', studentName: 'Asha Verma', marks: 91 });
    expect(r.subject).not.toMatch(/[\r\n]/); expect(JSON.stringify(r)).not.toMatch(/Asha|91/);
    for (const key of ['homework_published', 'homework_graded', 'results_published', 'fee_invoice_issued', 'payment_received']) for (const lang of ['en', 'hi']) { const m = renderTemplate(key, lang, {}); expect(`${m.subject} ${m.body}`).not.toMatch(/₹|Rs\.?|\d{3,}|score|marks|grade|%/i); }
    expect(renderTemplate('announcement', 'en', { title: 'x'.repeat(500), preview: 'y' }).subject.length).toBe(200);
  });
  it('retry schedule: 1m, 5m, 30m, 2h, 6h, then dead-letter', () => {
    const now = d('2026-11-01T00:00:00Z');
    expect(BACKOFF_MINUTES).toEqual([1, 5, 30, 120, 360]); expect(MAX_ATTEMPTS).toBe(6);
    expect([1, 2, 3, 4, 5].map((n) => (nextAttemptAfter(n, now) - now) / 60000)).toEqual([1, 5, 30, 120, 360]);
    expect(nextAttemptAfter(6, now)).toBeNull();
  });
  it('channel selection respects user preferences and school switches', () => {
    const u = { email: 'a@b.in', phone: '9876543210', notificationPreferences: {} };
    expect(channelsFor(u, {})).toEqual({ inApp: true, email: true, sms: false }); // sms is opt-in on both sides
    expect(channelsFor({ ...u, notificationPreferences: { sms: true } }, { sms: true }).sms).toBe(true);
    expect(channelsFor({ ...u, notificationPreferences: { sms: true } }, { sms: false }).sms).toBe(false);
    expect(channelsFor({ ...u, notificationPreferences: { email: false, inApp: false } }, {})).toMatchObject({ email: false, inApp: false });
    expect(channelsFor({ ...u, email: undefined }, {}).email).toBe(false);
    expect(channelsFor(u, { email: false }).email).toBe(false);
  });
});

describe('announcement and job rules', () => {
  it('audience plan and state machine', () => {
    expect(audiencePlan({ groups: ['parents'], sectionIds: ['s1'], classIds: ['c1'] })).toMatchObject({ parents: true, students: false, byScope: 'sections', teachers: false });
    expect(audiencePlan({ groups: ['students', 'teachers'], classIds: ['c1'] })).toMatchObject({ students: true, teachers: true, byScope: 'classes' });
    expect(audiencePlan({ groups: ['employees'] })).toMatchObject({ employees: true, byScope: 'school' });
    expect(annCan('draft', 'publishing')).toBe(true); expect(annCan('published', 'publishing')).toBe(false); expect(annCan('published', 'archived')).toBe(true); expect(annCan('archived', 'draft')).toBe(false);
    expect(isEditable('draft')).toBe(true); expect(isEditable('published')).toBe(false); expect(isEditable('publishing')).toBe(false);
    expect(preview('a'.repeat(300)).length).toBe(140); expect(preview('short')).toBe('short');
  });
  it('job scheduling', () => {
    const now = d('2026-11-01T10:00:00Z');
    expect(isDue({ everySec: 0 }, now, now)).toBe(true); expect(isDue({ everySec: 60 }, undefined, now)).toBe(true);
    expect(isDue({ everySec: 60 }, d('2026-11-01T09:59:30Z'), now)).toBe(false); expect(isDue({ everySec: 60 }, d('2026-11-01T09:58:59Z'), now)).toBe(true);
  });
});

describe('guardian link permissions', () => {
  it('profile, attendance, timetable, homework and pickup need only a verified link; results and fees need their own flags', () => {
    const link = { canViewFees: false, canViewResults: true };
    for (const f of ['profile', 'attendance', 'timetable', 'homework', 'pickup']) expect(linkAllows(link, f)).toBe(true);
    expect(linkAllows(link, 'results')).toBe(true); expect(linkAllows(link, 'fees')).toBe(false);
    expect(linkAllows({ canViewFees: true, canViewResults: false }, 'results')).toBe(false);
    expect(linkAllows({}, 'fees')).toBe(false);
  });
});

describe('request schemas', () => {
  it('homework bodies are strict (no status, no teacher, no school)', () => {
    const base = { academicSessionId: oid, sectionId: oid, subjectId: oid, title: 'Chapter 4', dueAt: '2030-01-01T10:00:00Z' };
    expect(hwVal.createBody.safeParse(base).success).toBe(true);
    for (const extra of [{ status: 'published' }, { teacherStaffId: oid }, { classId: oid }, { schoolId: oid }]) expect(hwVal.createBody.safeParse({ ...base, ...extra }).success, JSON.stringify(extra)).toBe(false);
    expect(hwVal.createBody.safeParse({ ...base, dueAt: 'not a date' }).success).toBe(false);
    expect(hwVal.feedbackBody.safeParse({ feedback: 'Well done', marks: 8 }).success).toBe(true); expect(hwVal.feedbackBody.safeParse({ feedback: 'Good', marks: -1 }).success).toBe(false);
    expect(hwVal.submissionText.safeParse({ text: '' }).success).toBe(false);
  });
  it('announcement, portal-account and student-submission bodies', () => {
    expect(annVal.createBody.safeParse({ title: 'Holiday', body: 'School closed on Friday', audience: { groups: ['parents', 'students'] } }).success).toBe(true);
    expect(annVal.createBody.safeParse({ title: 'Holiday', body: 'School closed on Friday', audience: { groups: [] } }).success).toBe(false);
    expect(annVal.createBody.safeParse({ title: 'Holiday', body: 'School closed on Friday', audience: { groups: ['parents', 'parents'] } }).success).toBe(false);
    expect(annVal.createBody.safeParse({ title: 'Holiday', body: 'School closed on Friday', audience: { groups: ['everyone'] } }).success).toBe(false);
    expect(annVal.createBody.safeParse({ title: 'Holiday', body: 'School closed on Friday', audience: { groups: ['parents'] }, status: 'published' }).success).toBe(false);
    expect(portalVal.provisionBody.safeParse({ kind: 'guardian', targetId: oid, email: 'P@Example.com' }).data.email).toBe('p@example.com');
    expect(portalVal.provisionBody.safeParse({ kind: 'teacher', targetId: oid, email: 'a@b.in' }).success).toBe(false);
    expect(portalVal.provisionBody.safeParse({ kind: 'student', targetId: oid, email: 'a@b.in', role: 'SCHOOL_ADMIN' }).success).toBe(false);
    expect(portalVal.hwSubmissionBody.safeParse({ text: 'My answer', studentId: oid }).success).toBe(false); // the student id never comes from the client
  });
});

describe('role templates after Phase H', () => {
  it('Parent and Student remain portal-only; no staff, fee or academic permission codes', () => {
    expect(by.PARENT.permissions).toEqual(['portal.parent.access']); expect(by.STUDENT.permissions).toEqual(['portal.student.access']);
  });
  it('announcement rights: clerks draft, Principal and Admin publish, others none', () => {
    expect(by.OFFICE_MANAGER.permissions).toEqual(expect.arrayContaining(['announcements.create', 'announcements.read', 'portal.accounts.manage'])); expect(by.OFFICE_MANAGER.permissions).not.toContain('announcements.publish');
    expect(ROLE_TEMPLATES.filter((r) => r.permissions.includes('announcements.publish')).map((r) => r.key).sort()).toEqual(['PRINCIPAL', 'SCHOOL_ADMIN']);
    for (const k of ['TEACHER', 'ACCOUNTANT', 'GATE_GUARD', 'BUS_DRIVER', 'HR_MANAGER', 'PARENT', 'STUDENT']) expect(by[k].permissions.some((p) => p.startsWith('announcements.')), k).toBe(false);
  });
  it('portal access belongs to parents and students only: administrators are not parents', () => {
    expect(ROLE_TEMPLATES.filter((r) => r.permissions.some((p) => p.startsWith('portal.parent.'))).map((r) => r.key)).toEqual(['PARENT']);
    expect(ROLE_TEMPLATES.filter((r) => r.permissions.some((p) => p.startsWith('portal.student.'))).map((r) => r.key)).toEqual(['STUDENT']);
  });
  it('only the office role and School Admin can create portal accounts', () => {
    expect(ROLE_TEMPLATES.filter((r) => r.permissions.includes('portal.accounts.manage')).map((r) => r.key).sort()).toEqual(['OFFICE_MANAGER', 'SCHOOL_ADMIN']);
  });
  it('teachers manage homework; all template permissions exist', () => {
    expect(by.TEACHER.permissions).toEqual(expect.arrayContaining(['homework.create', 'homework.update', 'homework.publish', 'homework.read']));
    for (const r of ROLE_TEMPLATES) for (const p of r.permissions) expect(PERMISSION_SET.has(p), `${r.key}:${p}`).toBe(true);
  });
});
