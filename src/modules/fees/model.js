import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const money = { type: Number, required: true, min: 0, validate: { validator: Number.isInteger, message: 'Money must be integer paise' } };
const base = { schoolId: { type: ObjectId, ref: 'School', required: true } };

const category = new mongoose.Schema({ ...base, name: { type: String, required: true, trim: true, maxlength: 60 }, code: { type: String, required: true, uppercase: true, trim: true, maxlength: 20 },
  type: { type: String, enum: ['tuition', 'transport', 'examination', 'activity', 'other'], default: 'other' }, status: { type: String, enum: ['active', 'archived'], default: 'active' } }, { timestamps: true });
category.index({ schoolId: 1, code: 1 }, { unique: true });
export const FeeCategory = mongoose.models.FeeCategory || mongoose.model('FeeCategory', category);

const structure = new mongoose.Schema({ ...base,
  academicSessionId: { type: ObjectId, ref: 'AcademicSession', required: true }, classId: { type: ObjectId, ref: 'SchoolClass', required: true }, name: { type: String, required: true, trim: true, maxlength: 80 },
  currency: { type: String, enum: ['INR'], default: 'INR' },
  items: { type: [{ _id: false, categoryId: { type: ObjectId, ref: 'FeeCategory', required: true }, name: { type: String, required: true }, amountPaise: { ...money, min: 1 } }], validate: [(a) => a.length >= 1 && a.length <= 20, '1 to 20 items'] },
  installments: { type: [{ _id: false, label: { type: String, required: true }, dueDate: { type: Date, required: true }, percentBp: { type: Number, required: true, min: 1, max: 10000 } }], validate: [(a) => a.length >= 1 && a.length <= 12, '1 to 12 installments'] },
  status: { type: String, enum: ['draft', 'active', 'archived'], default: 'draft' }, createdBy: { type: ObjectId, ref: 'User', required: true },
}, { timestamps: true, optimisticConcurrency: true });
structure.index({ schoolId: 1, academicSessionId: 1, classId: 1, name: 1 }, { unique: true });
export const FeeStructure = mongoose.models.FeeStructure || mongoose.model('FeeStructure', structure);

const assignment = new mongoose.Schema({ ...base, studentId: { type: ObjectId, ref: 'Student', required: true }, academicSessionId: { type: ObjectId, required: true }, feeStructureId: { type: ObjectId, ref: 'FeeStructure', required: true },
  status: { type: String, enum: ['active', 'cancelled'], default: 'active' }, createdBy: { type: ObjectId, ref: 'User', required: true } }, { timestamps: true });
assignment.index({ schoolId: 1, studentId: 1, feeStructureId: 1 }, { unique: true });
assignment.index({ schoolId: 1, feeStructureId: 1, status: 1 });
export const FeeAssignment = mongoose.models.FeeAssignment || mongoose.model('FeeAssignment', assignment);

const concession = new mongoose.Schema({ ...base, studentId: { type: ObjectId, ref: 'Student', required: true }, academicSessionId: { type: ObjectId, required: true },
  name: { type: String, required: true, trim: true, maxlength: 80 }, type: { type: String, enum: ['percent', 'flat'], required: true }, percentBp: { type: Number, min: 1, max: 10000 }, flatPaise: { type: Number, min: 1, validate: Number.isInteger },
  categoryId: { type: ObjectId, ref: 'FeeCategory', default: null }, reason: { type: String, required: true, maxlength: 300 },
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'revoked'], default: 'pending' },
  requestedBy: { type: ObjectId, required: true }, decidedBy: ObjectId, decidedAt: Date, decisionNote: String }, { timestamps: true });
concession.index({ schoolId: 1, studentId: 1, academicSessionId: 1, status: 1 });
export const FeeConcession = mongoose.models.FeeConcession || mongoose.model('FeeConcession', concession);

const invoice = new mongoose.Schema({ ...base,
  invoiceNumber: { type: String, required: true }, studentId: { type: ObjectId, ref: 'Student', required: true }, academicSessionId: { type: ObjectId, required: true },
  feeStructureId: { type: ObjectId, ref: 'FeeStructure', required: true }, installmentIndex: { type: Number, required: true }, label: { type: String, required: true },
  issueDate: { type: Date, required: true }, dueDate: { type: Date, required: true }, currency: { type: String, enum: ['INR'], default: 'INR' },
  lines: [{ _id: false, categoryId: ObjectId, name: String, amountPaise: Number }], concessionLines: [{ _id: false, name: String, amountPaise: Number }],
  subtotalPaise: money, concessionPaise: money, lateFeePaise: { ...money, default: 0 }, adjustmentPaise: { type: Number, default: 0, validate: Number.isInteger },
  totalPaise: money, paidPaise: { ...money, default: 0 },
  status: { type: String, enum: ['issued', 'void'], default: 'issued' }, voidedAt: Date, voidedBy: ObjectId, voidReason: String, lateFeeAppliedAt: Date, createdBy: { type: ObjectId, required: true },
}, { timestamps: true });
invoice.index({ schoolId: 1, invoiceNumber: 1 }, { unique: true });
invoice.index({ schoolId: 1, studentId: 1, feeStructureId: 1, installmentIndex: 1 }, { unique: true }); // generation is idempotent
invoice.index({ schoolId: 1, status: 1, dueDate: 1 });
invoice.index({ schoolId: 1, studentId: 1, dueDate: 1 });
export const FeeInvoice = mongoose.models.FeeInvoice || mongoose.model('FeeInvoice', invoice);

// Controlled financial adjustments: append-only, signed, with reason and actor. Invoices are never silently rewritten.
const adjustment = new mongoose.Schema({ ...base, invoiceId: { type: ObjectId, required: true }, amountPaise: { type: Number, required: true, validate: Number.isInteger }, reason: { type: String, required: true, maxlength: 300 }, by: { type: ObjectId, required: true } }, { timestamps: { createdAt: true, updatedAt: false } });
adjustment.index({ schoolId: 1, invoiceId: 1, createdAt: -1 });
export const InvoiceAdjustment = mongoose.models.InvoiceAdjustment || mongoose.model('InvoiceAdjustment', adjustment);
