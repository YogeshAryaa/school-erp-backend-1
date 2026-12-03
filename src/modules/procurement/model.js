import mongoose from 'mongoose';
import { REQ_STATUSES, PO_STATUSES, INVOICE_STATUSES } from './rules.js';

const { ObjectId } = mongoose.Schema.Types;
const base = { schoolId: { type: ObjectId, ref: 'School', required: true } };
const paise = { type: Number, min: 0, default: 0, validate: Number.isInteger };
const qty = { type: Number, min: 0, default: 0, validate: Number.isInteger };
const hist = { type: [{ _id: false, status: String, by: ObjectId, at: Date, note: String }], default: [] };

const vendor = new mongoose.Schema({ ...base, code: { type: String, required: true }, name: { type: String, required: true, trim: true, maxlength: 120 }, legalName: { type: String, trim: true, maxlength: 160 },
  status: { type: String, enum: ['active', 'inactive', 'blocked'], default: 'active' }, categories: { type: [String], default: [] },
  contacts: { type: [{ _id: false, name: { type: String, maxlength: 80 }, role: { type: String, maxlength: 60 }, phone: String, email: { type: String, lowercase: true, trim: true } }], default: [] },
  gstin: { type: String, uppercase: true, trim: true }, pan: { type: String, uppercase: true, trim: true }, paymentTermsDays: { type: Number, min: 0, max: 365, default: 30 },
  address: { line1: String, line2: String, city: String, state: String, pincode: String },
  bank: { type: { _id: false, accountName: String, accountNumber: { type: String, select: false }, ifsc: String, bankName: String, branch: String }, default: undefined },
  notes: { type: String, maxlength: 500 }, createdBy: { type: ObjectId, required: true } }, { timestamps: true, optimisticConcurrency: true });
vendor.index({ schoolId: 1, code: 1 }, { unique: true }); vendor.index({ schoolId: 1, status: 1, name: 1 });
vendor.index({ schoolId: 1, gstin: 1 }, { unique: true, partialFilterExpression: { gstin: { $type: 'string' } }, name: 'one_vendor_per_gstin' });
export const Vendor = mongoose.models.Vendor || mongoose.model('Vendor', vendor);

const reqItem = new mongoose.Schema({ lineNo: Number, itemId: { type: ObjectId, default: null }, description: { type: String, required: true, maxlength: 200 }, quantity: { type: Number, required: true, min: 1, validate: Number.isInteger }, unit: { type: String, required: true, maxlength: 20 },
  estimatedUnitPriceMinor: { type: Number, required: true, min: 0, validate: Number.isInteger }, estimatedAmountMinor: { type: Number, required: true, min: 0, validate: Number.isInteger } }, { _id: false });
const requisition = new mongoose.Schema({ ...base, number: { type: String, required: true }, departmentId: { type: ObjectId, ref: 'Department', default: null }, purpose: { type: String, required: true, maxlength: 500 }, requiredBy: { type: Date, required: true },
  budgetHead: { type: String, trim: true, maxlength: 60 }, budgetAccountId: { type: ObjectId, default: null }, items: { type: [reqItem], default: [] }, totalMinor: { type: Number, required: true, min: 1, validate: Number.isInteger }, requiredLevel: { type: Number, min: 1, max: 3 },
  status: { type: String, enum: REQ_STATUSES, default: 'draft' }, decision: { type: { _id: false, by: ObjectId, at: Date, level: Number, comment: String }, default: undefined }, purchaseOrderId: { type: ObjectId, default: null },
  createdBy: { type: ObjectId, required: true }, history: hist }, { timestamps: true, optimisticConcurrency: true });
requisition.index({ schoolId: 1, number: 1 }, { unique: true }); requisition.index({ schoolId: 1, status: 1, createdAt: -1 }); requisition.index({ schoolId: 1, createdBy: 1, createdAt: -1 });
export const Requisition = mongoose.models.Requisition || mongoose.model('Requisition', requisition);

const poLine = new mongoose.Schema({ lineNo: { type: Number, required: true }, itemId: { type: ObjectId, default: null }, description: { type: String, required: true, maxlength: 200 }, unit: { type: String, required: true, maxlength: 20 },
  quantity: { type: Number, required: true, min: 1, validate: Number.isInteger }, unitPriceMinor: { type: Number, required: true, min: 0, validate: Number.isInteger }, taxBp: { type: Number, default: 0, min: 0, max: 5000, validate: Number.isInteger },
  amountMinor: paise, taxMinor: paise, totalMinor: paise,
  receivedQty: qty, acceptedQty: qty, rejectedQty: qty, remainingQty: qty, billableQty: qty, billedQty: qty, // remainingQty = quantity - receivedQty; billableQty = accepted - billed on approved invoices
  asset: { type: { _id: false, category: { type: String, maxlength: 50 }, usefulLifeMonths: Number, salvageMinor: Number, warrantyMonths: Number }, default: undefined } }, { _id: false });
const order = new mongoose.Schema({ ...base, number: { type: String, required: true }, requisitionId: { type: ObjectId, required: true }, vendorId: { type: ObjectId, required: true }, status: { type: String, enum: PO_STATUSES, default: 'draft' },
  lines: { type: [poLine], default: [] }, subtotalMinor: paise, taxMinor: paise, totalMinor: paise, expectedDate: Date, terms: { type: String, maxlength: 1000 }, deliveryLocation: { type: String, maxlength: 200 },
  issuedAt: Date, issuedBy: ObjectId, sentTo: { type: [String], default: [] }, cancelReason: String, createdBy: { type: ObjectId, required: true }, history: hist }, { timestamps: true, optimisticConcurrency: true });
order.index({ schoolId: 1, number: 1 }, { unique: true }); order.index({ schoolId: 1, status: 1, createdAt: -1 }); order.index({ schoolId: 1, vendorId: 1, createdAt: -1 }); order.index({ schoolId: 1, requisitionId: 1 });
export const PurchaseOrder = mongoose.models.PurchaseOrder || mongoose.model('PurchaseOrder', order);

const grnLine = new mongoose.Schema({ poLineNo: Number, receivedQty: qty, acceptedQty: qty, rejectedQty: qty, rejectionReason: { type: String, maxlength: 300 }, quality: { type: String, enum: ['pass', 'partial', 'fail'] }, remarks: { type: String, maxlength: 300 },
  inventoryTransactionId: { type: ObjectId, default: null }, assetIds: { type: [ObjectId], default: [] } }, { _id: false });
const grn = new mongoose.Schema({ ...base, number: { type: String, required: true }, purchaseOrderId: { type: ObjectId, required: true }, vendorId: { type: ObjectId, required: true }, receivedDate: { type: Date, required: true }, deliveryNoteNo: { type: String, maxlength: 60 },
  lines: { type: [grnLine], default: [] }, notes: { type: String, maxlength: 500 }, receivedBy: { type: ObjectId, required: true },
  effects: { type: { _id: false, applied: { type: Boolean, default: false }, errors: { type: [String], default: [] } }, default: () => ({ applied: false, errors: [] }) } }, { timestamps: true });
grn.index({ schoolId: 1, number: 1 }, { unique: true }); grn.index({ schoolId: 1, purchaseOrderId: 1, receivedDate: -1 });
export const GoodsReceipt = mongoose.models.GoodsReceipt || mongoose.model('GoodsReceipt', grn);

const invLine = new mongoose.Schema({ poLineNo: Number, quantity: { type: Number, min: 1, validate: Number.isInteger }, unitPriceMinor: paise, taxBp: { type: Number, default: 0 }, amountMinor: paise, taxMinor: paise }, { _id: false });
const invoice = new mongoose.Schema({ ...base, number: { type: String, required: true }, vendorId: { type: ObjectId, required: true }, purchaseOrderId: { type: ObjectId, required: true }, vendorInvoiceNumber: { type: String, required: true, trim: true, maxlength: 40 },
  invoiceDate: { type: Date, required: true }, dueDate: Date, lines: { type: [invLine], default: [] }, subtotalMinor: paise, taxMinor: paise, totalMinor: paise, declaredTotalMinor: paise,
  status: { type: String, enum: INVOICE_STATUSES, required: true }, match: { type: { _id: false, result: String, overridable: Boolean, issues: [{ _id: false, kind: String, lineNo: Number, message: String }], matchedAt: Date }, default: undefined },
  approvedBy: ObjectId, approvedAt: Date, override: { type: { _id: false, by: ObjectId, reason: String, at: Date }, default: undefined }, rejectionReason: String,
  paid: { type: { _id: false, by: ObjectId, at: Date, reference: String, mode: String }, default: undefined },
  accounting: { type: { _id: false, billVoucherId: ObjectId, paymentVoucherId: ObjectId, warning: String }, default: undefined }, createdBy: { type: ObjectId, required: true }, history: hist }, { timestamps: true, optimisticConcurrency: true });
invoice.index({ schoolId: 1, number: 1 }, { unique: true }); invoice.index({ schoolId: 1, vendorId: 1, vendorInvoiceNumber: 1 }, { unique: true }); invoice.index({ schoolId: 1, status: 1, dueDate: 1 }); invoice.index({ schoolId: 1, purchaseOrderId: 1 });
export const VendorInvoice = mongoose.models.VendorInvoice || mongoose.model('VendorInvoice', invoice);

const settings = new mongoose.Schema({ ...base, approvalTiers: { type: [{ _id: false, upToMinor: { type: Number, default: null }, level: Number }], default: undefined }, poToleranceBp: { type: Number, default: 1000, min: 0, max: 5000 },
  priceToleranceBp: { type: Number, default: 0, min: 0, max: 2000 }, totalToleranceMinor: { type: Number, default: 100, min: 0, max: 100000 },
  accounting: { type: { _id: false, payableAccountId: ObjectId, defaultExpenseAccountId: ObjectId, inputTaxAccountId: ObjectId, bankAccountId: ObjectId }, default: undefined }, updatedBy: ObjectId }, { timestamps: true });
settings.index({ schoolId: 1 }, { unique: true });
export const ProcurementSettings = mongoose.models.ProcurementSettings || mongoose.model('ProcurementSettings', settings);
