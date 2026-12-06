import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams, phone, pincode } from '../../shared/validation/common.js';
import { GSTIN, PAN, IFSC, MAX_QTY, MAX_MINOR, GST_RATES_BP, REQ_STATUSES, PO_STATUSES, INVOICE_STATUSES } from './rules.js';

export { idParams };
const text = (n, min = 1) => z.string().trim().min(min).max(n);
const minor = z.number().int().min(0).max(MAX_MINOR);
const quantity = z.number().int().min(1).max(MAX_QTY);
const reason = z.string().trim().min(5).max(500);
const upper = (re, msg) => z.string().trim().toUpperCase().regex(re, msg);
const taxBp = z.number().int().refine((n) => GST_RATES_BP.includes(n), `Tax must be one of ${GST_RATES_BP.map((b) => `${b / 100}%`).join(', ')}`);

// ---- vendors
const contact = z.object({ name: text(80), role: z.string().trim().max(60).optional(), phone: phone.optional(), email: z.string().trim().toLowerCase().email().max(120).optional() }).strict();
const bank = z.object({ accountName: text(100), accountNumber: z.string().trim().regex(/^\d{6,20}$/, '6-20 digits'), ifsc: upper(IFSC, 'Invalid IFSC'), bankName: z.string().trim().max(80).optional(), branch: z.string().trim().max(80).optional() }).strict();
const vendorShape = { name: text(120, 2), legalName: z.string().trim().max(160).optional(), categories: z.array(text(40)).max(10).optional(), contacts: z.array(contact).max(5).optional(),
  gstin: upper(GSTIN, 'Invalid GSTIN').optional(), pan: upper(PAN, 'Invalid PAN').optional(), paymentTermsDays: z.number().int().min(0).max(365).optional(),
  address: z.object({ line1: z.string().trim().max(200).optional(), line2: z.string().trim().max(200).optional(), city: z.string().trim().max(80).optional(), state: z.string().trim().max(80).optional(), pincode: pincode.optional() }).strict().optional(),
  bank: bank.optional(), notes: z.string().trim().max(500).optional() };
export const vendorBody = z.object(vendorShape).strict();
export const vendorPatch = z.object({ ...Object.fromEntries(Object.entries(vendorShape).map(([k, v]) => [k, v.optional()])), status: z.enum(['active', 'inactive', 'blocked']).optional() }).strict().refine((b) => Object.keys(b).length > 0, 'Nothing to update');
export const vendorList = z.object({ ...listQueryShape, status: z.enum(['active', 'inactive', 'blocked']).optional(), category: z.string().max(40).optional() }).strict();
export const statusBody = z.object({ status: z.enum(['active', 'inactive', 'blocked']), reason: reason.optional() }).strict();

// ---- requisitions
const reqItem = z.object({ itemId: objectId.optional(), description: text(200), quantity, unit: text(20), estimatedUnitPriceMinor: minor }).strict();
export const requisitionBody = z.object({ departmentId: objectId.optional(), purpose: text(500, 5), requiredBy: dateOnly, budgetHead: z.string().trim().max(60).optional(), budgetAccountId: objectId.optional(), items: z.array(reqItem).min(1).max(50), submit: z.boolean().optional() }).strict();
export const requisitionPatch = z.object({ departmentId: objectId.nullable().optional(), purpose: text(500, 5).optional(), requiredBy: dateOnly.optional(), budgetHead: z.string().trim().max(60).optional(), budgetAccountId: objectId.nullable().optional(), items: z.array(reqItem).min(1).max(50).optional() }).strict().refine((b) => Object.keys(b).length > 0, 'Nothing to update');
export const requisitionList = z.object({ ...listQueryShape, status: z.enum(REQ_STATUSES).optional(), departmentId: objectId.optional(), mine: z.enum(['true']).optional(), awaiting: z.enum(['me']).optional() }).strict();
export const commentBody = z.object({ comment: z.string().trim().max(500).optional() }).strict();
export const returnBody = z.object({ comment: reason }).strict();
export const rejectBody = z.object({ comment: reason }).strict();

// ---- purchase orders
const poLine = z.object({ lineNo: z.number().int().min(1).max(50).optional(), itemId: objectId.optional(), description: text(200), unit: text(20), quantity, unitPriceMinor: minor, taxBp: taxBp.default(0),
  asset: z.object({ category: text(50), usefulLifeMonths: z.number().int().min(1).max(600), salvageMinor: minor.optional(), warrantyMonths: z.number().int().min(0).max(120).optional() }).strict().optional() }).strict();
export const orderBody = z.object({ requisitionId: objectId, vendorId: objectId, expectedDate: dateOnly.optional(), terms: z.string().trim().max(1000).optional(), deliveryLocation: z.string().trim().max(200).optional(), lines: z.array(poLine).min(1).max(50) }).strict();
export const orderList = z.object({ ...listQueryShape, status: z.enum(PO_STATUSES).optional(), vendorId: objectId.optional(), requisitionId: objectId.optional() }).strict();
export const cancelBody = z.object({ reason }).strict();
export const issueBody = z.object({ sentTo: z.array(z.string().trim().toLowerCase().email().max(120)).max(5).optional() }).strict();

// ---- goods receipts
const grnLine = z.object({ poLineNo: z.number().int().min(1).max(50), receivedQty: z.number().int().min(1).max(MAX_QTY), acceptedQty: z.number().int().min(0).max(MAX_QTY), rejectedQty: z.number().int().min(0).max(MAX_QTY), rejectionReason: z.string().trim().max(300).optional(), remarks: z.string().trim().max(300).optional() }).strict();
export const grnBody = z.object({ purchaseOrderId: objectId, receivedDate: dateOnly, deliveryNoteNo: z.string().trim().max(60).optional(), notes: z.string().trim().max(500).optional(), lines: z.array(grnLine).min(1).max(50) }).strict();
export const grnList = z.object({ ...listQueryShape, purchaseOrderId: objectId.optional(), vendorId: objectId.optional() }).strict();

// ---- vendor invoices
const invLine = z.object({ poLineNo: z.number().int().min(1).max(50), quantity, unitPriceMinor: minor, taxBp: taxBp.default(0) }).strict();
export const invoiceBody = z.object({ purchaseOrderId: objectId, vendorInvoiceNumber: text(40), invoiceDate: dateOnly, dueDate: dateOnly.optional(), declaredTotalMinor: minor, lines: z.array(invLine).min(1).max(50) }).strict();
export const invoiceList = z.object({ ...listQueryShape, status: z.enum(INVOICE_STATUSES).optional(), vendorId: objectId.optional(), purchaseOrderId: objectId.optional(), overdue: z.enum(['true']).optional() }).strict();
export const approveInvoiceBody = z.object({ overrideReason: reason.optional() }).strict();
export const payBody = z.object({ reference: text(60, 3), mode: z.enum(['bank', 'cash', 'upi', 'cheque']).default('bank') }).strict();
export const fileBody = z.object({ category: z.enum(['attachment', 'invoice', 'agreement', 'tax_certificate', 'bank_proof', 'other']).default('attachment') }).strict();

// ---- settings and reports
const tier = z.object({ upToMinor: minor.nullable(), level: z.number().int().min(1).max(3) }).strict();
export const settingsBody = z.object({ approvalTiers: z.array(tier).min(1).max(3).optional(), poToleranceBp: z.number().int().min(0).max(5000).optional(), priceToleranceBp: z.number().int().min(0).max(2000).optional(), totalToleranceMinor: z.number().int().min(0).max(100000).optional(),
  accounting: z.object({ payableAccountId: objectId, defaultExpenseAccountId: objectId, inputTaxAccountId: objectId.optional(), bankAccountId: objectId.optional() }).strict().nullable().optional() }).strict().refine((b) => Object.keys(b).length > 0, 'Nothing to update');
export const depreciationQuery = z.object({ ...listQueryShape, asOf: dateOnly.optional() }).strict();
