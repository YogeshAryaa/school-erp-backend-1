import crypto from 'node:crypto';
import { env } from '../../config/env.js';

/** Detects the real file type from magic bytes; the client-supplied MIME type and extension are never trusted. */
export function detectMime(buf) {
  if (!buf || buf.length < 4) return null;
  if (buf.subarray(0, 4).toString('latin1') === '%PDF') return 'application/pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

export const STANDARD_CATEGORIES = ['birth_certificate', 'transfer_certificate', 'photo', 'address_proof', 'medical', 'report_card', 'other'];
export const RESTRICTED_CATEGORIES = ['medical'];
export const OWNER_TYPES = ['student', 'admission', 'homework', 'homework_submission', 'task', 'security_incident', 'reimbursement', 'complaint'];
/** Homework files are handled only through the homework/portal routes, which do their own section and ownership checks. */
export const HOMEWORK_OWNER_TYPES = ['homework', 'homework_submission', 'task', 'security_incident']; // route-only owners (name kept for history)
export const HOMEWORK_CATEGORIES = ['resource', 'submission', 'evidence', 'other'];

export const OWNER_PERMS = {
  student: { read: 'student_documents.read', upload: 'student_documents.upload', verify: 'student_documents.verify' },
  admission: { read: 'admissions.read', upload: 'admissions.update', verify: 'admissions.review' },
  voucher: { read: 'accounting.vouchers.read', upload: 'accounting.vouchers.create', verify: 'accounting.vouchers.approve' },
  vendor: { read: 'procurement.vendors.read', upload: 'procurement.vendors.manage', verify: 'procurement.vendors.manage' },
  vendor_invoice: { read: 'procurement.invoices.read', upload: 'procurement.invoices.create', verify: 'procurement.invoices.approve' },
};
/** Owner types whose files are attached through their own module's endpoints (permission already checked there). */
export const FINANCE_OWNER_TYPES = ['voucher', 'vendor', 'vendor_invoice'];
export const FINANCE_CATEGORIES = ['attachment', 'invoice', 'agreement', 'tax_certificate', 'bank_proof', 'other'];

const secret = () => env.DOWNLOAD_URL_SECRET ?? crypto.createHash('sha256').update(`download-url:${env.JWT_ACCESS_SECRET}`).digest('hex');
const mac = (payload) => crypto.createHmac('sha256', secret()).update(payload).digest('base64url');

/** Expiring, tamper-proof download credential bound to one document and school. */
export function signDownloadToken({ documentId, schoolId }, ttlSec = env.DOWNLOAD_LINK_TTL_SEC, now = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ d: String(documentId), s: String(schoolId), e: now + ttlSec * 1000 })).toString('base64url');
  return { token: `${payload}.${mac(payload)}`, expiresAt: new Date(now + ttlSec * 1000) };
}

export function verifyDownloadToken(token, now = Date.now()) {
  if (typeof token !== 'string' || token.length > 400) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = Buffer.from(mac(payload));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  try {
    const { d, s, e } = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return e > now ? { documentId: d, schoolId: s } : null;
  } catch { return null; }
}
