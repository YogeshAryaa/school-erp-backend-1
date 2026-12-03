import crypto from 'node:crypto';
import { AppError } from '../../shared/errors/AppError.js';
import { env } from '../../config/env.js';
import { toCsv } from '../../shared/utils/csv.js';
import { toXlsx } from '../../shared/utils/xlsx.js';
import { newDoc, write, table, footers } from '../../shared/utils/pdf.js';
import { School } from '../schools/model.js';
import { recordAudit } from '../audit/service.js';
import { AuditLog } from '../audit/model.js';
import { storage } from '../documents/storage.js';
import { Student } from '../students/model.js';
import { SchoolClass } from '../classes/model.js';
import { Section } from '../sections/model.js';
import { Staff } from '../staff/model.js';
import { Department } from '../departments/model.js';
import { JobRole } from '../jobRoles/model.js';
import { VisitorLog } from '../security/model.js';
import { LibraryLoan, BookCopy } from '../library/model.js';
import { InventoryItem } from '../facilities/model.js';
import { ExportJob } from './model.js';
import { EXPORT_TYPES, EXPORT_TTL_DAYS, LINK_TTL_SECONDS, MAX_EXPORT_ROWS, MAX_PDF_ROWS, EXPORT_FORMATS, EXPORT_LABELS, schoolWide } from './rules.js';

const ymd = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const nameOf = (list, id) => list.find((x) => String(x._id) === String(id))?.name ?? '';
const cap = (q) => q.limit(MAX_EXPORT_ROWS + 1).lean();

/** Row builders: minimal columns only. No contact details, dates of birth, salaries, health or fee data. */
const BUILDERS = {
  async students(schoolId, f) {
    const students = await cap(Student.find({ schoolId, ...(f.status && { status: f.status }) }).select('admissionNumber firstName lastName gender status current').sort({ admissionNumber: 1 }));
    const [classes, sections] = await Promise.all([SchoolClass.find({ schoolId }).select('name').lean(), Section.find({ schoolId }).select('name').lean()]);
    return students.map((s) => [s.admissionNumber, `${s.firstName} ${s.lastName}`.trim(), nameOf(classes, s.current?.classId), nameOf(sections, s.current?.sectionId), s.gender, s.status]);
  },
  async staff_directory(schoolId, f) {
    const staff = await cap(Staff.find({ schoolId, ...(f.status && { status: f.status }) }).select('employeeCode firstName lastName departmentId jobRoleId employmentType status joiningDate').sort({ employeeCode: 1 }));
    const [deps, roles] = await Promise.all([Department.find({ schoolId }).select('name').lean(), JobRole.find({ schoolId }).select('name').lean()]);
    return staff.map((s) => [s.employeeCode, `${s.firstName} ${s.lastName}`.trim(), nameOf(deps, s.departmentId), nameOf(roles, s.jobRoleId), s.employmentType, s.status, ymd(s.joiningDate)]);
  },
  async visitor_log(schoolId, f) {
    const rows = await cap(VisitorLog.find({ schoolId, ...((f.from || f.to) && { expectedOn: { ...(f.from && { $gte: new Date(f.from) }), ...(f.to && { $lte: new Date(f.to) }) } }) }).sort({ expectedOn: -1 }));
    return rows.map((v) => [v.passNumber, v.visitorName, v.organization ?? '', v.visitPurpose, ymd(v.expectedOn), v.checkInAt ?? '', v.checkOutAt ?? '', v.status]);
  },
  async library_loans(schoolId, f) {
    const loans = await cap(LibraryLoan.find({ schoolId, ...(f.status && { status: f.status }) }).sort({ issuedAt: -1 }));
    const copies = await BookCopy.find({ schoolId, _id: { $in: loans.map((l) => l.copyId) } }).select('accessionNumber').lean();
    return loans.map((l) => [copies.find((c) => String(c._id) === String(l.copyId))?.accessionNumber ?? '', l.borrowerType, ymd(l.issuedAt), ymd(l.dueAt), ymd(l.returnedAt), l.status]);
  },
  async inventory_items(schoolId, f) {
    const items = await cap(InventoryItem.find({ schoolId, ...(f.status && { status: f.status }) }).sort({ itemCode: 1 }));
    return items.map((i) => [i.itemCode, i.name, i.category ?? '', i.unit, i.stock, i.reorderLevel]);
  },
  async audit_logs(schoolId, f) {
    const rows = await cap(AuditLog.find({ schoolId, ...((f.from || f.to) && { createdAt: { ...(f.from && { $gte: new Date(f.from) }), ...(f.to && { $lte: new Date(`${f.to}T23:59:59Z`) }) } }) }).sort({ createdAt: -1 }));
    return rows.map((a) => [a.createdAt, a.action, a.resourceType, a.resourceId ?? '', a.result, a.actorId ?? '']);
  },
};

/**
 * Creates an export. The caller needs the export right AND school-wide read access to that data (an export can never widen what
 * someone is allowed to see). The file is stored privately, expires, and creating it is audited with the filters but not the data.
 */
async function renderPdf(schoolId, exportType, headers, rows) {
  const school = await School.findById(schoolId).select('name').lean();
  const doc = newDoc({ title: `${EXPORT_LABELS[exportType]} export`, layout: 'landscape' });
  doc.fontSize(15).fillColor('#5B1F4B'); write(doc, `${school?.name ?? 'School'}: ${EXPORT_LABELS[exportType]}`, 40, 36);
  doc.fontSize(8).fillColor('#555555'); write(doc, `Generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC · ${rows.length} row${rows.length === 1 ? '' : 's'}`, 40, 56);
  doc.y = 74; doc.x = 40; table(doc, headers, rows); footers(doc); doc.end();
  return doc.finished;
}
async function render(format, schoolId, exportType, headers, rows) {
  if (format === 'xlsx') return toXlsx(EXPORT_LABELS[exportType], headers, rows);
  if (format === 'pdf') return renderPdf(schoolId, exportType, headers, rows);
  return Buffer.from(toCsv(headers, rows), 'utf8');
}
export async function createExport(schoolId, actorId, access, { exportType, filters, format = 'csv' }, ctx) {
  const def = EXPORT_TYPES[exportType]; if (!def) throw AppError.validation([{ location: 'body', path: 'exportType', message: 'Unknown export type' }]);
  if (!schoolWide(access.grants, def.permission)) throw AppError.forbidden('Exports need school-wide read access to this data.');
  const rows = await BUILDERS[exportType](schoolId, filters ?? {});
  if (rows.length > MAX_EXPORT_ROWS) throw AppError.conflict(`This export has more than ${MAX_EXPORT_ROWS} rows. Narrow the filters.`, 'EXPORT_TOO_LARGE');
  if (!Object.hasOwn(EXPORT_FORMATS, format)) throw AppError.validation([{ location: 'body', path: 'format', message: 'Choose csv, xlsx or pdf' }]);
  if (format === 'pdf' && rows.length > MAX_PDF_ROWS) throw AppError.conflict(`A PDF export can hold at most ${MAX_PDF_ROWS} rows. Narrow the filters or choose Excel or CSV.`, 'EXPORT_TOO_LARGE');
  const buffer = await render(format, schoolId, exportType, def.headers, rows);
  const key = await storage.put(schoolId, buffer);
  const job = await ExportJob.create({ schoolId, exportType, format, filters: filters ?? {}, rowCount: rows.length, sizeBytes: buffer.length, storageKey: key, requestedBy: actorId, expiresAt: new Date(Date.now() + EXPORT_TTL_DAYS * 86400000) });
  await recordAudit(ctx, { schoolId, actorId, action: 'exports.create', resourceType: 'export', resourceId: job._id, changes: { exportType, format, rowCount: rows.length, filters } });
  return { data: { export: publicJob(job.toObject()) } };
}
const publicJob = ({ storageKey, ...rest }) => rest;
export async function listMine(schoolId, actorId) { return { data: { exports: (await ExportJob.find({ schoolId, requestedBy: actorId }).sort({ createdAt: -1 }).limit(50).lean()).map(publicJob) } }; }
async function mine(schoolId, actorId, id) { const j = await ExportJob.findOne({ _id: id, schoolId, requestedBy: actorId }); if (!j) throw AppError.notFound('Export not found.'); return j; }
export async function getExport(schoolId, actorId, id) { return { data: { export: publicJob((await mine(schoolId, actorId, id)).toObject()) } }; }

// Signed, short-lived download links (separate key from document links, so one kind of link can never open the other).
const key = () => crypto.createHmac('sha256', env.JWT_ACCESS_SECRET).update('export-download-links').digest();
export function signExportToken(claims, ttlSec = LINK_TTL_SECONDS, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ ...claims, exp: Math.floor(now / 1000) + ttlSec })).toString('base64url');
  return `${payload}.${crypto.createHmac('sha256', key()).update(payload).digest('base64url')}`;
}
export function verifyExportToken(token, now = Date.now()) {
  const [payload, sig] = String(token).split('.'); if (!payload || !sig) return null;
  const expected = crypto.createHmac('sha256', key()).update(payload).digest('base64url');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try { const c = JSON.parse(Buffer.from(payload, 'base64url').toString()); return c.exp * 1000 > now ? c : null; } catch { return null; }
}
export async function issueLink(schoolId, actorId, id, ctx) {
  const j = await mine(schoolId, actorId, id);
  if (j.status !== 'ready' || j.expiresAt < new Date()) throw AppError.conflict('This export has expired. Create a new one.', 'EXPORT_EXPIRED');
  await recordAudit(ctx, { schoolId, actorId, action: 'exports.link', resourceType: 'export', resourceId: id });
  return { data: { url: `/api/v1/exports/download/${signExportToken({ e: String(j._id), s: String(schoolId), u: String(actorId) })}`, expiresInSeconds: LINK_TTL_SECONDS } };
}
/** Redeems a link: the signature, expiry, export state and (re-checked) ownership must all hold. The link is NOT a login. */
export async function download(token, ctx) {
  const c = verifyExportToken(token); if (!c) throw AppError.notFound('This link is invalid or has expired.');
  const j = await ExportJob.findOne({ _id: c.e, schoolId: c.s, requestedBy: c.u, status: 'ready', expiresAt: { $gt: new Date() } });
  if (!j) throw AppError.notFound('This link is invalid or has expired.');
  const buffer = await storage.get(j.storageKey);
  await ExportJob.updateOne({ _id: j._id }, { $inc: { downloadCount: 1 }, $set: { lastDownloadedAt: new Date() } });
  await recordAudit(ctx, { schoolId: c.s, actorId: c.u, action: 'exports.download', resourceType: 'export', resourceId: c.e });
  const f = EXPORT_FORMATS[Object.hasOwn(EXPORT_FORMATS, j.format) ? j.format : 'csv'];
  return { buffer, filename: `${j.exportType}-${ymd(j.createdAt)}.${f.ext}`, contentType: f.type };
}
/** Job: expired exports lose their file (the row stays as history). */
export async function purgeExpiredExports(now = new Date()) {
  let purged = 0;
  for (const j of await ExportJob.find({ status: 'ready', expiresAt: { $lte: now } }).limit(500)) {
    const claimed = await ExportJob.updateOne({ _id: j._id, status: 'ready' }, { $set: { status: 'expired' }, $unset: { storageKey: 1 } });
    if (!claimed.modifiedCount) continue; await storage.remove(j.storageKey).catch(() => {}); purged += 1;
  }
  return { purged };
}
