import { describe, it, expect, afterEach, vi } from 'vitest';
import request from 'supertest';
import app from '../../src/app.js';
import { actAs, SOME_ID } from '../helpers/actAs.js';
import { newDoc, write, safeDeva } from '../../src/shared/utils/pdf.js';
import { renderReportCard, renderPayslip, renderCertificate } from '../../src/modules/printables/render.js';
import { certificatePdfForPortal, certificatePdfForStaff } from '../../src/modules/printables/service.js';
import { Certificate } from '../../src/modules/casework/model.js';
import { School } from '../../src/modules/schools/model.js';

afterEach(() => vi.restoreAllMocks());
/** The documents look up the school's name and logo; these tests have no database, so the school has neither. */
const noSchoolDetails = () => vi.spyOn(School, 'findById').mockReturnValue({ select: () => ({ lean: async () => ({ name: 'S', branding: {} }) }) });
const pages = (buf) => (buf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length;
const get = (path, token) => request(app).get(`/api/v1${path}`).set('authorization', token);

describe('Hindi text never breaks a PDF', () => {
  // These words make fontkit throw with the Noto Sans Devanagari font alone ("है", "रेखा", "सुरेश", ...). Names like these are everywhere in a school.
  const WORDS = ['है', 'है।', 'रे', 'रेखा', 'रेशमा', 'सुरेश', 'रंजन', 'रंगोली', 'करें', 'मीरा जोशी', 'आशा वर्मा'];
  it.each(WORDS)('writes %s', async (word) => {
    const doc = newDoc({ title: 't' }); doc.fontSize(12);
    expect(() => write(doc, `${word} / Name`, 40, 40, { width: 300 })).not.toThrow(); doc.end();
    expect((await doc.finished).subarray(0, 5).toString()).toBe('%PDF-');
  });
  it('falls back word by word, then cluster by cluster, then "?" when neither font can draw something', () => {
    // A fake document whose first font cannot shape "क" and whose second cannot shape "क" or "ख": the real fonts have no such gap we could rely on in a test.
    const breaks = { deva: ['क'], deva2: ['क', 'ख'] };
    const fake = { _cur: 'latin', font(n) { this._cur = n; return this; }, get _font() { const cur = this._cur; return { font: { layout: (t) => { if ((breaks[cur] ?? []).some((c) => t.includes(c))) throw new Error('cannot shape'); } } }; } };
    expect(safeDeva(fake, 'ग घ')).toEqual([{ font: 'deva', text: 'ग घ' }]); // fine as a whole
    expect(safeDeva(fake, 'कख ग')).toEqual([{ font: 'latin', text: '?' }, { font: 'deva', text: 'ख' }, { font: 'deva', text: ' ' }, { font: 'deva', text: 'ग' }]);
    expect(safeDeva(fake, 'खा ग')).toEqual([{ font: 'deva', text: 'खा ग' }]); // the first font copes, so the second is never needed
  });
  it('writing text that needs the fallbacks still yields a valid PDF', async () => {
    const doc = newDoc({ title: 't' }); doc.fontSize(12); expect(() => write(doc, 'कॅँ मीरा है। Name', 40, 40, { width: 200 })).not.toThrow(); doc.end();
    expect((await doc.finished).subarray(0, 5).toString()).toBe('%PDF-');
  });
});

describe('document renderers', () => {
  const subject = (i) => ({ subject: i % 2 ? 'हिंदी' : `Subject ${i}`, maxMarks: 100, marks: 60 + i, status: 'present', percentage: 60 + i, grade: 'B', passed: true, counted: true });
  it('report card: handles absent, exempt and a long subject list without breaking', async () => {
    const base = { schoolName: 'श्री विद्या मंदिर', exam: { name: 'Annual 2026', type: 'annual' }, student: { name: 'आशा वर्मा', admissionNumber: 'ADM-1', className: 'Class 5', sectionName: 'A' } };
    const small = await renderReportCard({ ...base, result: { subjects: [subject(1), { subject: 'Maths', maxMarks: 100, marks: null, status: 'absent', percentage: 0, grade: 'E', passed: false, counted: true }, { subject: 'Art', status: 'exempt', counted: false }], totalObtained: 61, totalMax: 200, percentage: 30.5, grade: 'E', resultStatus: 'fail', teacherRemark: 'है।', principalRemark: null, publishedAt: new Date() } });
    expect(small.subarray(0, 5).toString()).toBe('%PDF-'); expect(pages(small)).toBe(1);
    const long = await renderReportCard({ ...base, result: { subjects: Array.from({ length: 70 }, (_, i) => subject(i)), totalObtained: 1, totalMax: 1, percentage: 100, grade: 'A', resultStatus: 'pass' } });
    expect(pages(long)).toBeGreaterThan(1);
  });
  it('payslip and certificate render on one page each', async () => {
    const ps = await renderPayslip({ schoolName: 'S', payslip: { period: '2026-10', staff: { employeeCode: 'T-1', name: 'मीरा जोशी' }, earnings: [{ name: 'Basic', amountMinor: 3500000 }], deductions: [], grossMinor: 3500000, deductionsMinor: 0, netMinor: 3500000, attendance: {}, paidAt: new Date(), paymentReference: null } });
    const ce = await renderCertificate({ certificate: { certificateType: 'transfer', certificateNumber: 'CERT-2026-0001', verificationCode: 'AB12', issuedAt: new Date(), content: { schoolName: 'S', studentName: 'आशा वर्मा', admissionNumber: 'ADM-1', issuedOn: '2026-11-18' } } });
    expect(pages(ps)).toBe(1); expect(pages(ce)).toBe(1);
  });
});

describe('certificates print only when issued, and only for the right child', () => {
  const cert = (status) => ({ _id: SOME_ID, status, certificateType: 'bonafide', certificateNumber: 'CERT-2026-0002', verificationCode: 'AB12', issuedAt: new Date(), content: { schoolName: 'S', studentName: 'A B', admissionNumber: 'ADM-2' } });
  it.each(['requested', 'approved', 'rejected', 'cancelled', 'revoked'])('a %s certificate cannot be printed', async (status) => {
    vi.spyOn(Certificate, 'findOne').mockReturnValue({ lean: async () => cert(status) }); // the portal path
    await expect(certificatePdfForPortal('s1', { _id: 'stu1' }, SOME_ID)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATE_TRANSITION' });
    vi.restoreAllMocks(); vi.spyOn(Certificate, 'findOne').mockResolvedValue({ toObject: () => cert(status) }); // the staff path
    await expect(certificatePdfForStaff('s1', SOME_ID)).rejects.toMatchObject({ status: 409 });
  });
  it('the portal looks the certificate up by THIS child, so another child\'s certificate is a 404', async () => {
    const spy = vi.spyOn(Certificate, 'findOne').mockReturnValue({ lean: async () => null });
    await expect(certificatePdfForPortal('s1', { _id: 'stu1' }, SOME_ID)).rejects.toMatchObject({ status: 404 });
    expect(spy.mock.calls[0][0]).toMatchObject({ _id: SOME_ID, schoolId: 's1', studentId: 'stu1' });
  });
  it('an issued certificate comes back as a PDF with a safe file name', async () => {
    noSchoolDetails();
    vi.spyOn(Certificate, 'findOne').mockReturnValue({ lean: async () => cert('issued') });
    const out = await certificatePdfForPortal('s1', { _id: 'stu1' }, SOME_ID);
    expect(out.buffer.subarray(0, 5).toString()).toBe('%PDF-'); expect(out.filename).toBe('bonafide-certificate-CERT-2026-0002.pdf');
  });
  it('the staff route answers with a PDF download that is never cached', async () => {
    noSchoolDetails();
    vi.spyOn(Certificate, 'findOne').mockResolvedValue({ toObject: () => cert('issued') });
    const res = await get(`/certificates/${SOME_ID}/pdf`, actAs(['certificates.read'])).buffer(true).parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(res.status).toBe(200); expect(res.headers['content-type']).toBe('application/pdf'); expect(res.headers['cache-control']).toBe('no-store'); expect(res.headers['content-disposition']).toContain('attachment');
    expect(res.body.subarray(0, 5).toString()).toBe('%PDF-');
  });
});

describe('PDF routes keep exactly the rights of the matching JSON routes', () => {
  const CASES = [
    [`/report-cards/pdf?examId=${SOME_ID}&studentId=${SOME_ID}`, 'results.read'],
    ['/payslips/mine/pdf?period=2026-10', 'payroll.payslips.read_own'],
    [`/staff/${SOME_ID}/payslips/pdf?period=2026-10`, 'payroll.payslips.read'],
    [`/certificates/${SOME_ID}/pdf`, 'certificates.read'],
    [`/portal/parent/children/${SOME_ID}/report-cards/${SOME_ID}/pdf`, 'portal.parent.access'],
    [`/portal/parent/children/${SOME_ID}/certificates/${SOME_ID}/pdf`, 'portal.parent.access'],
    [`/portal/student/report-cards/${SOME_ID}/pdf`, 'portal.student.access'],
  ];
  it.each(CASES)('%s is denied without %s', async (path, needed) => {
    const other = ['results.read', 'payroll.payslips.read_own', 'payroll.payslips.read', 'certificates.read', 'portal.parent.access', 'portal.student.access'].filter((p) => p !== needed);
    const res = await get(path, actAs(other));
    expect([res.status, res.body.error?.code]).toEqual([403, 'FORBIDDEN']);
  });
  it('payslip PDFs need a valid YYYY-MM period and nothing else', async () => {
    const token = actAs(['payroll.payslips.read_own']);
    for (const q of ['', '?period=2026-13', '?period=2026-1', '?period=2026-10&staffId=x', '?period=../../etc']) expect((await get(`/payslips/mine/pdf${q}`, token)).status).toBe(400);
  });
  it('report card PDFs need both ids', async () => {
    expect((await get(`/report-cards/pdf?examId=${SOME_ID}`, actAs(['results.read']))).status).toBe(400);
  });
});
