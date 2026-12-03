import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const money = (extra = {}) => ({ type: Number, validate: { validator: Number.isInteger, message: 'Money must be integer paise' }, min: 0, ...extra });

const payment = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true }, studentId: { type: ObjectId, ref: 'Student', required: true },
  method: { type: String, enum: ['cash', 'bank_transfer', 'cheque', 'upi_offline', 'card_offline', 'online', 'other'], required: true },
  provider: { type: String, enum: ['razorpay', 'mock'], default: undefined }, providerOrderId: String, providerPaymentId: String,
  amountPaise: money({ required: true, min: 1 }), currency: { type: String, enum: ['INR'], default: 'INR' },
  status: { type: String, enum: ['created', 'pending', 'captured', 'failed', 'under_review'], default: 'created' },
  allocatedPaise: money({ default: 0 }), refundedPaise: money({ default: 0 }), refundReservedPaise: money({ default: 0 }),
  intendedAllocations: { type: [{ _id: false, invoiceId: ObjectId, amountPaise: Number }], default: [] }, // set at checkout, applied only after a verified capture
  reference: String, receivedOn: Date, receiptNumber: String, capturedAt: Date, note: { type: String, maxlength: 300 },
  history: { type: [{ _id: false, status: String, at: Date, note: String }], default: [] },
  recordedBy: { type: ObjectId, ref: 'User' },
}, { timestamps: true });
payment.index({ schoolId: 1, providerPaymentId: 1 }, { unique: true, partialFilterExpression: { providerPaymentId: { $type: 'string' } }, name: 'one_payment_per_provider_txn' });
payment.index({ provider: 1, providerOrderId: 1 }, { unique: true, partialFilterExpression: { providerOrderId: { $type: 'string' } }, name: 'one_payment_per_order' });
payment.index({ schoolId: 1, receiptNumber: 1 }, { unique: true, partialFilterExpression: { receiptNumber: { $type: 'string' } } });
payment.index({ schoolId: 1, method: 1, reference: 1 }, { unique: true, partialFilterExpression: { reference: { $type: 'string' }, status: 'captured' }, name: 'one_capture_per_offline_reference' });
payment.index({ schoolId: 1, studentId: 1, createdAt: -1 });
payment.index({ schoolId: 1, status: 1, createdAt: -1 });
export const Payment = mongoose.models.Payment || mongoose.model('Payment', payment);

// Append-only ledger of allocations. A refund adds 'reversal' rows; nothing is ever updated or deleted.
const allocation = new mongoose.Schema({
  schoolId: { type: ObjectId, required: true }, paymentId: { type: ObjectId, required: true }, invoiceId: { type: ObjectId, required: true }, studentId: { type: ObjectId, required: true },
  kind: { type: String, enum: ['allocation', 'reversal'], default: 'allocation' }, amountPaise: money({ required: true, min: 1 }),
  reversesAllocationId: ObjectId, refundId: ObjectId, by: ObjectId,
}, { timestamps: { createdAt: true, updatedAt: false } });
allocation.index({ schoolId: 1, paymentId: 1 }); allocation.index({ schoolId: 1, invoiceId: 1 });
allocation.index({ refundId: 1, reversesAllocationId: 1 }, { unique: true, partialFilterExpression: { kind: 'reversal' }, name: 'one_reversal_per_refund_allocation' });
export const PaymentAllocation = mongoose.models.PaymentAllocation || mongoose.model('PaymentAllocation', allocation);

const refund = new mongoose.Schema({
  schoolId: { type: ObjectId, required: true }, paymentId: { type: ObjectId, ref: 'Payment', required: true }, studentId: { type: ObjectId, required: true },
  amountPaise: money({ required: true, min: 1 }), reason: { type: String, required: true, maxlength: 300 },
  status: { type: String, enum: ['requested', 'approved', 'rejected', 'processing', 'processed', 'failed'], default: 'requested' },
  applyStatus: { type: String, enum: ['pending', 'applied'], default: 'pending' },
  requestedBy: { type: ObjectId, required: true }, approvedBy: ObjectId, approvedAt: Date, decisionNote: String, processedBy: ObjectId, processedAt: Date,
  providerRefundId: String, reference: String, failureReason: String,
}, { timestamps: true });
refund.index({ schoolId: 1, paymentId: 1, status: 1 }); refund.index({ schoolId: 1, status: 1, createdAt: -1 });
refund.index({ providerRefundId: 1 }, { unique: true, partialFilterExpression: { providerRefundId: { $type: 'string' } } });
export const Refund = mongoose.models.Refund || mongoose.model('Refund', refund);

const webhookEvent = new mongoose.Schema({ provider: { type: String, required: true }, eventId: { type: String, required: true }, type: String, receivedAt: { type: Date, default: Date.now } });
webhookEvent.index({ provider: 1, eventId: 1 }, { unique: true });
webhookEvent.index({ receivedAt: 1 }, { expireAfterSeconds: 90 * 24 * 3600 });
export const WebhookEvent = mongoose.models.WebhookEvent || mongoose.model('WebhookEvent', webhookEvent);
