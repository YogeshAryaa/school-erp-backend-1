import { AppError } from '../../shared/errors/AppError.js';
import { School } from '../schools/model.js';
import { Subject } from '../subjects/model.js';
import { SchoolClass } from '../classes/model.js';
import { Section } from '../sections/model.js';
import { Certificate } from '../casework/model.js';
import { reportCard as staffReportCard } from '../examinations/service.js';
import { reportCard as portalReportCard } from '../portal/service.js';
import { myPayslips, staffPayslips } from '../payroll/service.js';
import { getCertificate } from '../casework/certificate.service.js';
import { logoForDocuments } from '../media/service.js';
import { renderReportCard, renderPayslip, renderCertificate } from './render.js';

/**
 * Every PDF is built from the SAME service call as the matching JSON endpoint, so who may see it, which records they may see and what gets audited
 * cannot drift apart. This file only adds names and layout.
 */
const slug = (s) => String(s ?? '').normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'document';
const schoolName = async (schoolId) => (await School.findById(schoolId).select('name').lean())?.name;
async function classNames(schoolId, classId, sectionId) {
  const [c, s] = await Promise.all([classId ? SchoolClass.findOne({ _id: classId, schoolId }).select('name').lean() : null, sectionId ? Section.findOne({ _id: sectionId, schoolId }).select('name').lean() : null]);
  return { className: c?.name, sectionName: s?.name };
}

export async function reportCardPdfForStaff(schoolId, grants, query) {
  const { data } = await staffReportCard(schoolId, grants, query); // throws 404 when out of the caller's scope
  const subjects = new Map((await Subject.find({ schoolId, _id: { $in: data.result.subjects.map((s) => s.subjectId) } }).select('name').lean()).map((s) => [String(s._id), s.name]));
  const result = { ...data.result, subjects: data.result.subjects.map((s) => ({ ...s, subject: subjects.get(String(s.subjectId)) ?? null })) };
  const student = { name: `${data.student.firstName} ${data.student.lastName}`, admissionNumber: data.student.admissionNumber, ...(await classNames(schoolId, data.result.classId, data.result.sectionId)) };
  return { buffer: await renderReportCard({ schoolName: await schoolName(schoolId), exam: data.exam, student, result, logo: await logoForDocuments(schoolId) }), filename: `report-card-${slug(data.student.admissionNumber)}-${slug(data.exam?.name)}.pdf` };
}
/** For the parent and student portals: `student` is the already-verified linked child (or the signed-in student). */
export async function reportCardPdfForPortal(schoolId, student, examId) {
  const { data } = await portalReportCard(schoolId, student, examId);
  const names = await classNames(schoolId, student.current?.classId, student.current?.sectionId);
  return { buffer: await renderReportCard({ schoolName: await schoolName(schoolId), exam: data.exam, student: { ...data.student, ...names }, result: data.result, logo: await logoForDocuments(schoolId) }), filename: `report-card-${slug(data.student.admissionNumber)}-${slug(data.exam?.name)}.pdf` };
}

async function payslipPdf(schoolId, payslips, period) {
  const p = payslips.find((x) => x.period === period);
  if (!p) throw AppError.notFound('No paid payslip for that period.');
  return { buffer: await renderPayslip({ schoolName: await schoolName(schoolId), payslip: p, logo: await logoForDocuments(schoolId) }), filename: `payslip-${slug(p.staff.employeeCode)}-${period}.pdf` };
}
export async function myPayslipPdf(schoolId, actorId, { period }, ctx) { return payslipPdf(schoolId, (await myPayslips(schoolId, actorId, { year: period.slice(0, 4) }, ctx)).data.payslips, period); }
export async function staffPayslipPdf(schoolId, grants, actorId, staffId, { period }, ctx) { return payslipPdf(schoolId, (await staffPayslips(schoolId, grants, actorId, staffId, { year: period.slice(0, 4) }, ctx)).data.payslips, period); }

/** Only an ISSUED certificate can be printed: a draft, rejected, cancelled or revoked one must never look official. */
async function certificatePdf(schoolId, certificate) {
  if (certificate.status !== 'issued') throw AppError.conflict(`A ${certificate.status} certificate cannot be printed.`, 'INVALID_STATE_TRANSITION');
  return { buffer: await renderCertificate({ certificate, logo: await logoForDocuments(schoolId) }), filename: `${slug(certificate.certificateType)}-certificate-${slug(certificate.certificateNumber)}.pdf` };
}
export async function certificatePdfForStaff(schoolId, id) { return certificatePdf(schoolId, (await getCertificate(schoolId, id)).data.certificate); }
export async function certificatePdfForPortal(schoolId, student, id) {
  const c = await Certificate.findOne({ _id: id, schoolId, studentId: student._id }).lean(); // the certificate must belong to THIS child
  if (!c) throw AppError.notFound('Certificate not found.');
  return certificatePdf(schoolId, c);
}
