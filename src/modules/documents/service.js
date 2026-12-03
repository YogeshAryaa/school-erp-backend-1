import { AppError } from '../../shared/errors/AppError.js';
import { sha256 } from '../../shared/utils/crypto.js';
import { env } from '../../config/env.js';
import { recordAudit } from '../audit/service.js';
import { hasPermission } from '../permissions/service.js';
import { Student } from '../students/model.js';
import { resolveStudentScope } from '../students/rules.js';
import { AdmissionApplication } from '../admissions/model.js';
import { Homework, HomeworkSubmission } from '../homework/model.js';
import { Task } from '../tasks/model.js';
import { SecurityIncident } from '../security/model.js';
import { Reimbursement } from '../claims/model.js';
import { Complaint } from '../casework/model.js';
import { Voucher } from '../accounting/model.js';
import { Vendor, VendorInvoice } from '../procurement/model.js';
import { SchoolSettings } from '../schools/settings.model.js';
import { Document, publicDoc } from './model.js';
import { FINANCE_OWNER_TYPES, FINANCE_CATEGORIES, OWNER_PERMS, RESTRICTED_CATEGORIES, STANDARD_CATEGORIES, HOMEWORK_OWNER_TYPES, HOMEWORK_CATEGORIES, detectMime, signDownloadToken, verifyDownloadToken } from './rules.js';
import { storage } from './storage.js';
import { scanner } from './scanner.js';

const MAX_PER_OWNER = 40;
const can = (access, code) => hasPermission(access.grants, code);

function requirePerm(access, ownerType, action, extra) {
  if (HOMEWORK_OWNER_TYPES.includes(ownerType)) throw AppError.forbidden('Homework files are accessed through the homework endpoints.');
  const code = OWNER_PERMS[ownerType]?.[action];
  if (!code || !can(access, code)) throw AppError.forbidden();
  // Student documents are only reachable by callers with school-wide student scope until scoped access exists (Phases E/H).
  if (ownerType === 'student' && resolveStudentScope(access.grants.filter((g) => g.code === code)) === 'none') throw AppError.notFound('Resource not found.');
  if (extra?.restricted && !can(access, 'student_documents.read_restricted')) throw AppError.forbidden('This document category is restricted.');
}

async function assertOwner(schoolId, ownerType, ownerId) {
  const Model = { student: Student, admission: AdmissionApplication, homework: Homework, homework_submission: HomeworkSubmission, task: Task, security_incident: SecurityIncident, reimbursement: Reimbursement, complaint: Complaint, voucher: Voucher, vendor: Vendor, vendor_invoice: VendorInvoice }[ownerType];
  if (!(await Model.exists({ _id: ownerId, schoolId }))) throw AppError.notFound('Resource not found.');
}

async function allowedCategories(schoolId, ownerType) {
  if (HOMEWORK_OWNER_TYPES.includes(ownerType)) return HOMEWORK_CATEGORIES;
  if (ownerType === 'student') return STANDARD_CATEGORIES;
  if (FINANCE_OWNER_TYPES.includes(ownerType)) return FINANCE_CATEGORIES;
  if (ownerType === 'reimbursement') return ['receipt', 'other']; // claims upload 'receipt'; without this the default branch rejected it
  if (ownerType === 'complaint') return ['evidence', 'other'];
  const s = await SchoolSettings.findOne({ schoolId }).lean();
  return [...(s?.documents?.admissionRequired ?? []).map((d) => d.code), 'other'];
}

export async function uploadDocument({ schoolId, actorId, access, ownerType, ownerId, category, file }, ctx) {
  const restricted = RESTRICTED_CATEGORIES.includes(category);
  requirePerm(access, ownerType, 'upload', { restricted });
  return storeDocument({ schoolId, actorId, ownerType, ownerId, category, file }, ctx);
}

/**
 * Validation + storage WITHOUT a permission check. Callers (documents routes, homework routes, student portal) must have
 * authorised the actor for this owner first. Content is sniffed, size-limited, scanned and stored privately.
 */
export async function storeDocument({ schoolId, actorId, ownerType, ownerId, category, file }, ctx) {
  const restricted = RESTRICTED_CATEGORIES.includes(category);
  if (!file) throw AppError.validation([{ location: 'body', path: 'file', message: 'A file is required (multipart field "file")' }]);
  if (ownerType === 'admission' && restricted) throw AppError.validation([{ location: 'body', path: 'category', message: 'Restricted categories cannot be attached to admissions' }]);
  await assertOwner(schoolId, ownerType, ownerId);
  if (!(await allowedCategories(schoolId, ownerType)).includes(category)) throw AppError.validation([{ location: 'body', path: 'category', message: 'Unknown document category for this record' }]);
  if (await Document.countDocuments({ schoolId, ownerType, ownerId }) >= MAX_PER_OWNER) throw AppError.conflict('Document limit reached for this record.', 'LIMIT_REACHED');
  const mimeType = detectMime(file.buffer); // content sniffing; declared type/extension ignored
  if (!mimeType) throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'Only PDF, JPEG and PNG files are accepted.');
  const verdict = await scanner.scan(file.buffer);
  if (!verdict.clean) throw new AppError(422, 'MALWARE_DETECTED', 'The file failed malware scanning.');
  const storageKey = await storage.put(schoolId, file.buffer);
  let doc;
  try {
    doc = await Document.create({ schoolId, ownerType, ownerId, category, restricted, originalName: file.originalname.replace(/[^\w.\- ]/g, '_').slice(0, 200), mimeType, sizeBytes: file.size, sha256: sha256(file.buffer), storageKey, uploadedBy: actorId });
  } catch (err) { await storage.remove(storageKey); throw err; } // no orphaned blobs
  await recordAudit(ctx, { schoolId, actorId, action: 'documents.upload', resourceType: 'document', resourceId: doc._id, changes: { ownerType, ownerId: String(ownerId), category } });
  return { data: { document: publicDoc(doc) } };
}

export async function listDocuments({ schoolId, access, ownerType, ownerId }) {
  requirePerm(access, ownerType, 'read');
  await assertOwner(schoolId, ownerType, ownerId);
  const docs = await Document.find({ schoolId, ownerType, ownerId }).sort({ createdAt: -1 }).lean();
  const canRestricted = can(access, 'student_documents.read_restricted');
  return { data: { documents: docs.filter((d) => !d.restricted || canRestricted).map(publicDoc) } };
}

async function loadDoc(schoolId, id, select) {
  const doc = await Document.findOne({ _id: id, schoolId }).select(select);
  if (!doc) throw AppError.notFound('Document not found.');
  return doc;
}

export async function reviewDocument({ schoolId, actorId, access, id, decision, reason }, ctx) {
  const doc = await loadDoc(schoolId, id);
  requirePerm(access, doc.ownerType, 'verify', { restricted: doc.restricted });
  const updated = await Document.findOneAndUpdate({ _id: id, schoolId, status: 'uploaded' },
    { $set: { status: decision, reviewedBy: actorId, reviewedAt: new Date(), rejectionReason: decision === 'rejected' ? reason : null } }, { new: true });
  if (!updated) throw AppError.conflict('Only uploaded documents can be reviewed.', 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: `documents.${decision === 'verified' ? 'verify' : 'reject'}`, resourceType: 'document', resourceId: id, reason, changes: { ownerType: doc.ownerType, category: doc.category } });
  return { data: { document: publicDoc(updated) } };
}

/** Issues a signed link after the caller has authorised access to this document (used by homework and portal routes). */
export async function issueDownloadLink({ schoolId, actorId, doc }, ctx) {
  const { token, expiresAt } = signDownloadToken({ documentId: doc._id, schoolId });
  await recordAudit(ctx, { schoolId, actorId, action: 'documents.link_issued', resourceType: 'document', resourceId: doc._id, changes: { category: doc.category } });
  return { data: { url: `/api/v1/documents/download/${token}`, expiresAt, expiresInSeconds: env.DOWNLOAD_LINK_TTL_SEC } };
}

export async function createDownloadLink({ schoolId, actorId, access, id }, ctx) {
  const doc = await loadDoc(schoolId, id);
  requirePerm(access, doc.ownerType, 'read', { restricted: doc.restricted });
  const { token, expiresAt } = signDownloadToken({ documentId: doc._id, schoolId });
  await recordAudit(ctx, { schoolId, actorId, action: 'documents.link_issued', resourceType: 'document', resourceId: id, changes: { category: doc.category } });
  return { data: { url: `/api/v1/documents/download/${token}`, expiresAt, expiresInSeconds: env.DOWNLOAD_LINK_TTL_SEC } };
}

/** The signed token is the credential (no session): it is short-lived, bound to one document and school, and every use is audited. */
export async function redeemDownload(token, ctx) {
  const claims = verifyDownloadToken(token);
  if (!claims) throw AppError.forbidden('Download link is invalid or has expired.', 'INVALID_DOWNLOAD_TOKEN');
  const doc = await loadDoc(claims.schoolId, claims.documentId, '+storageKey');
  const buffer = await storage.get(doc.storageKey);
  await recordAudit(ctx, { schoolId: claims.schoolId, action: 'documents.download', resourceType: 'document', resourceId: doc._id, changes: { category: doc.category } });
  return { buffer, mimeType: doc.mimeType, filename: doc.originalName };
}
