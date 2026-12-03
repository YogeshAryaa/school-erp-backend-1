import { randomBytes } from 'node:crypto';
import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped } from '../../shared/database/scoped.js';
import { nextSequence, pad } from '../../shared/database/counter.js';
import { localDateString } from '../../shared/utils/dates.js';
import { recordAudit } from '../audit/service.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { School } from '../schools/model.js';
import { Student } from '../students/model.js';
import { SchoolClass } from '../classes/model.js';
import { Section } from '../sections/model.js';
import { FeeInvoice } from '../fees/model.js';
import { Certificate } from './model.js';
import { canMoveCert, certificateBlockers, verificationCode } from './rules.js';

const hist = (status, by, note) => ({ status, by, at: new Date(), note });
async function blockersFor(schoolId, studentId, type) {
  const student = await Student.findOne({ _id: studentId, schoolId }).select('status').lean(); if (!student) throw AppError.validation([{ location: 'body', path: 'studentId', message: 'Student does not exist in this school' }]);
  const dues = type === 'transfer' ? await FeeInvoice.countDocuments({ schoolId, studentId, status: 'issued', $expr: { $gt: ['$totalPaise', '$paidPaise'] } }) : 0;
  return certificateBlockers(type, { studentStatus: student.status, dues });
}
export async function requestCertificate(schoolId, actorId, body, ctx) {
  const blockers = await blockersFor(schoolId, body.studentId, body.certificateType);
  if (blockers.length && body.certificateType !== 'transfer') throw AppError.conflict(blockers[0], 'CERTIFICATE_BLOCKED'); // a transfer request may be filed early; approval and issue re-check
  const c = await Certificate.create({ ...body, schoolId, requestedBy: actorId, history: [hist('requested', actorId)] });
  await recordAudit(ctx, { schoolId, actorId, action: 'certificates.request', resourceType: 'certificate', resourceId: c._id, changes: { type: c.certificateType, studentId: String(c.studentId) } });
  return { data: { certificate: c.toObject() } };
}
export async function listCertificates(schoolId, q) { const { items, meta } = await listScoped(Certificate, schoolId, q, { filterFields: ['status', 'studentId', 'certificateType'], sortFields: ['createdAt'], defaultSort: '-createdAt', select: '-content' }); return { data: { certificates: items }, meta }; }
export const getCertificate = async (schoolId, id) => ({ data: { certificate: (await getOr404(Certificate, schoolId, id, 'Certificate')).toObject() } });
async function move(schoolId, actorId, id, from, to, set, action, ctx, reason) {
  const upd = await Certificate.findOneAndUpdate({ _id: id, schoolId, status: { $in: from } }, { $set: { status: to, ...set }, $push: { history: hist(to, actorId, reason) } }, { new: true });
  if (!upd) { const e = await Certificate.findOne({ _id: id, schoolId }).lean(); if (!e) throw AppError.notFound('Certificate not found.'); throw AppError.conflict(`A ${e.status} certificate cannot become ${to}.`, canMoveCert(e.status, to) ? 'VERSION_CONFLICT' : 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action, resourceType: 'certificate', resourceId: id, reason, changes: { to } });
  return upd;
}
export async function approveCertificate(schoolId, actorId, id, ctx) {
  const c = await getOr404(Certificate, schoolId, id, 'Certificate'); if (String(c.requestedBy) === String(actorId)) throw AppError.forbidden('You cannot approve your own request.', 'SEPARATION_OF_DUTIES');
  const blockers = await blockersFor(schoolId, c.studentId, c.certificateType); if (blockers.length) throw AppError.conflict(blockers[0], 'CERTIFICATE_BLOCKED');
  return { data: { certificate: (await move(schoolId, actorId, id, ['requested'], 'approved', { approvedBy: actorId, approvedAt: new Date() }, 'certificates.approve', ctx)).toObject() } };
}
export const rejectCertificate = async (s, a, id, { reason }, ctx) => ({ data: { certificate: (await move(s, a, id, ['requested'], 'rejected', { decisionReason: reason }, 'certificates.reject', ctx, reason)).toObject() } });
export const cancelCertificate = async (s, a, id, ctx) => { const c = await getOr404(Certificate, s, id, 'Certificate'); if (String(c.requestedBy) !== String(a)) throw AppError.notFound('Certificate not found.'); return { data: { certificate: (await move(s, a, id, ['requested', 'approved'], 'cancelled', {}, 'certificates.cancel', ctx)).toObject() } }; };
export const revokeCertificate = async (s, a, id, { reason }, ctx) => ({ data: { certificate: (await move(s, a, id, ['issued'], 'revoked', { revokedBy: a, revokedAt: new Date(), revokeReason: reason }, 'certificates.revoke', ctx, reason)).toObject() } });
/** Issue: re-checks the blockers, then freezes a snapshot of the student's details and assigns the number and verification code. */
export async function issueCertificate(schoolId, actorId, id, ctx) {
  const c = await getOr404(Certificate, schoolId, id, 'Certificate'); if (c.status !== 'approved') throw AppError.conflict('Only an approved certificate can be issued.', 'INVALID_STATE_TRANSITION');
  const blockers = await blockersFor(schoolId, c.studentId, c.certificateType); if (blockers.length) throw AppError.conflict(blockers[0], 'CERTIFICATE_BLOCKED');
  const [student, school, tz] = await Promise.all([Student.findOne({ _id: c.studentId, schoolId }).lean(), School.findById(schoolId).select('name').lean(), getSchoolTimezone(schoolId)]);
  const [cls, sec] = await Promise.all([student.current?.classId ? SchoolClass.findOne({ _id: student.current.classId, schoolId }).select('name').lean() : null, student.current?.sectionId ? Section.findOne({ _id: student.current.sectionId, schoolId }).select('name').lean() : null]);
  const now = new Date(); const number = `CERT-${now.getUTCFullYear()}-${pad(await nextSequence(schoolId, `certificate:${now.getUTCFullYear()}`), 4)}`;
  const content = { schoolName: school?.name, type: c.certificateType, purpose: c.purpose, studentName: `${student.firstName} ${student.lastName}`.trim(), admissionNumber: student.admissionNumber, dateOfBirth: student.dateOfBirth, className: cls?.name, sectionName: sec?.name, studentStatus: student.status, issuedOn: localDateString(now, tz) };
  return { data: { certificate: (await move(schoolId, actorId, id, ['approved'], 'issued', { certificateNumber: number, verificationCode: verificationCode(randomBytes(8).toString('hex')), content, issuedAt: now, issuedBy: actorId }, 'certificates.issue', ctx)).toObject() } };
}
/** Public check: needs the printed code; reveals only that the certificate is genuine and what it says about type, date and name. */
export async function verifyCertificate(code) {
  const c = await Certificate.findOne({ verificationCode: code.toUpperCase() }).select('certificateNumber certificateType status issuedAt content').lean();
  if (!c) return { data: { valid: false } };
  if (c.status !== 'issued') return { data: { valid: false, status: c.status } };
  return { data: { valid: true, certificateNumber: c.certificateNumber, type: c.certificateType, issuedOn: c.content?.issuedOn, studentName: c.content?.studentName, schoolName: c.content?.schoolName } };
}
export async function certificatesForStudent(schoolId, studentId) { return { data: { certificates: await Certificate.find({ schoolId, studentId }).select('-content -history').sort({ createdAt: -1 }).limit(50).lean() } }; }
