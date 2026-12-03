import { newDoc, write, table, footers } from '../../shared/utils/pdf.js';

/** Pure renderers: data in, PDF Buffer out. They never read the database, so what is printed is exactly what the caller was allowed to see. */
const rupees = (minor) => `₹${new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format((minor ?? 0) / 100)}`;
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const INK = '#2B2B2B'; const ACCENT = '#5B1F4B'; const MUTED = '#666666';

function header(doc, schoolName, title, subtitle, logo) {
  const w = doc.page.width - doc.page.margins.left - doc.page.margins.right; const x = doc.page.margins.left; let top = 40;
  if (logo) { try { doc.image(logo, x + w / 2 - 28, 32, { fit: [56, 56], align: 'center', valign: 'center' }); top = 94; } catch { /* a logo that cannot be drawn never blocks the document */ } }
  doc.fillColor(ACCENT).fontSize(18); write(doc, schoolName ?? 'School', x, top, { width: w, align: 'center' });
  doc.fillColor(INK).fontSize(13); write(doc, title, x, doc.y + 4, { width: w, align: 'center' });
  if (subtitle) { doc.fillColor(MUTED).fontSize(9); write(doc, subtitle, x, doc.y + 2, { width: w, align: 'center' }); }
  doc.moveTo(x, doc.y + 8).lineTo(x + w, doc.y + 8).strokeColor(ACCENT).lineWidth(1).stroke(); doc.y += 20; doc.x = x; doc.fillColor(INK);
}
/** Label/value pairs in two columns. */
function facts(doc, pairs) {
  const x = doc.page.margins.left; const col = (doc.page.width - doc.page.margins.left - doc.page.margins.right) / 2; let y = doc.y;
  pairs.filter(([, v]) => v !== undefined && v !== null && v !== '').forEach(([k, v], i) => {
    const cx = x + (i % 2) * col; if (i % 2 === 0 && i > 0) y += 32;
    doc.fontSize(8).fillColor(MUTED); write(doc, k.toUpperCase(), cx, y, { width: col - 10, lineBreak: false });
    doc.fontSize(10).fillColor(INK); write(doc, String(v), cx, y + 9, { width: col - 10, lineBreak: false });
  });
  doc.y = y + 34; doc.x = x;
}
const finish = async (doc, note) => { footers(doc, note); doc.end(); return doc.finished; };
const RESULT_TEXT = { pass: 'Pass', fail: 'Fail', not_applicable: 'Not applicable' };

/** data: { schoolName, exam, student: { name, admissionNumber, className?, sectionName? }, result } */
export async function renderReportCard({ schoolName, exam, student, result, logo }) {
  const doc = newDoc({ title: `Report card: ${student.name}` });
  header(doc, schoolName, 'Report Card', `${exam?.name ?? ''}${exam?.type ? ` (${String(exam.type).replaceAll('_', ' ')})` : ''}`, logo);
  facts(doc, [['Student', student.name], ['Admission number', student.admissionNumber], ['Class', [student.className, student.sectionName].filter(Boolean).join(' - ')], ['Published', day(result.publishedAt)]]);
  const rows = result.subjects.map((s) => {
    const absent = s.status === 'absent'; const exempt = s.status === 'exempt' || s.counted === false;
    return [s.subject ?? '', s.maxMarks ?? '', exempt ? 'Exempt' : absent ? 'Absent' : s.marks ?? '', exempt ? '' : s.percentage === null || s.percentage === undefined ? '' : `${s.percentage}%`, exempt ? '' : s.grade ?? '', exempt ? '' : s.passed ? 'Pass' : 'Fail'];
  });
  const u = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  table(doc, ['Subject', 'Max', 'Obtained', 'Percent', 'Grade', 'Result'], rows, { widths: [u * 0.34, u * 0.12, u * 0.15, u * 0.13, u * 0.12, u * 0.14], fontSize: 9, rowHeight: 20 });
  doc.moveDown(1); doc.x = doc.page.margins.left;
  facts(doc, [['Total', `${result.totalObtained ?? 0} / ${result.totalMax ?? 0}`], ['Percentage', result.percentage === null || result.percentage === undefined ? '' : `${result.percentage}%`], ['Grade', result.grade], ['Overall result', RESULT_TEXT[result.resultStatus] ?? '']]);
  for (const [label, text] of [["Class teacher's remark", result.teacherRemark], ["Principal's remark", result.principalRemark]]) {
    if (!text) continue; doc.fontSize(8).fillColor(MUTED); write(doc, label.toUpperCase(), doc.page.margins.left, doc.y, { width: u }); doc.fontSize(10).fillColor(INK); write(doc, text, doc.page.margins.left, doc.y + 2, { width: u }); doc.moveDown(0.6);
  }
  return finish(doc, 'Computer-generated report card · Confidential: for the student and their guardians');
}

/** data: { schoolName, payslip } where payslip is the shape returned by the payslip endpoints. */
export async function renderPayslip({ schoolName, payslip: p, logo }) {
  const doc = newDoc({ title: `Payslip ${p.period}: ${p.staff.name}` });
  header(doc, schoolName, 'Payslip', `Pay period ${p.period}`, logo);
  const a = p.attendance ?? {};
  facts(doc, [['Employee', p.staff.name], ['Employee code', p.staff.employeeCode], ['Paid on', day(p.paidAt)], ['Payment reference', p.paymentReference], ['Working days', a.workingDays], ['Absent / unpaid leave days', a.absentDays !== undefined || a.unpaidLeaveDays !== undefined ? `${a.absentDays ?? 0} / ${a.unpaidLeaveDays ?? 0}` : '']]);
  const u = doc.page.width - doc.page.margins.left - doc.page.margins.right; const w = [u * 0.7, u * 0.3];
  table(doc, ['Earnings', 'Amount'], [...(p.earnings ?? []).map((l) => [l.name, rupees(l.amountMinor)]), ['Gross pay', rupees(p.grossMinor)]], { widths: w, fontSize: 9, rowHeight: 18 });
  doc.moveDown(0.8); doc.x = doc.page.margins.left;
  table(doc, ['Deductions', 'Amount'], [...(p.deductions ?? []).map((l) => [l.name, rupees(l.amountMinor)]), ['Total deductions', rupees(p.deductionsMinor)]], { widths: w, fontSize: 9, rowHeight: 18 });
  doc.moveDown(1); doc.x = doc.page.margins.left; doc.fontSize(12).fillColor(ACCENT); write(doc, `Net pay: ${rupees(p.netMinor)}`, doc.page.margins.left, doc.y, { width: u, align: 'right' });
  return finish(doc, 'Computer-generated payslip · Confidential: for the employee only');
}

const CERT_TITLE = { bonafide: 'Bonafide Certificate', character: 'Character Certificate', transfer: 'Transfer Certificate', study: 'Study Certificate' };
/** data: { certificate } with certificateNumber, verificationCode, issuedAt and the frozen content snapshot. */
export async function renderCertificate({ certificate: c, logo }) {
  const k = c.content ?? {}; const title = CERT_TITLE[c.certificateType] ?? 'Certificate';
  const doc = newDoc({ title: `${title} ${c.certificateNumber}` }); const u = doc.page.width - doc.page.margins.left - doc.page.margins.right; const x = doc.page.margins.left;
  header(doc, k.schoolName, title, `Certificate no. ${c.certificateNumber}`, logo);
  doc.y += 30;
  const klass = [k.className, k.sectionName].filter(Boolean).join(' - ');
  const body = c.certificateType === 'bonafide'
    ? `This is to certify that ${k.studentName}, admission number ${k.admissionNumber}${k.dateOfBirth ? `, born on ${day(k.dateOfBirth)}` : ''}, is a bonafide student of ${k.schoolName}${klass ? `, studying in ${klass}` : ''}.`
    : `This certificate is issued by ${k.schoolName} to ${k.studentName}, admission number ${k.admissionNumber}${k.dateOfBirth ? `, born on ${day(k.dateOfBirth)}` : ''}${klass ? `, class ${klass}` : ''}.`;
  doc.fontSize(12).fillColor(INK); write(doc, body, x, doc.y, { width: u, lineGap: 6 });
  if (k.purpose) { doc.moveDown(1); write(doc, `Purpose: ${k.purpose}`, x, doc.y, { width: u, lineGap: 4 }); }
  doc.moveDown(2); doc.fontSize(10); write(doc, `Date of issue: ${k.issuedOn ?? day(c.issuedAt)}`, x, doc.y, { width: u });
  doc.moveDown(5); doc.fontSize(9).fillColor(MUTED); write(doc, 'Authorised signatory', x, doc.y, { width: u, align: 'right' });
  doc.moveDown(2); doc.fontSize(9); write(doc, `Verification code: ${c.verificationCode}. Anyone can confirm this certificate is genuine with this code on the school's certificate verification service.`, x, doc.y, { width: u });
  return finish(doc, 'Issued by the school management system · A revoked certificate no longer verifies');
}
