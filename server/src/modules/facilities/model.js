import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const base = { schoolId: { type: ObjectId, ref: 'School', required: true } };
export const WO_CATEGORIES = ['electrical', 'plumbing', 'carpentry', 'hvac', 'it', 'civil', 'safety', 'general'];

const asset = new mongoose.Schema({ ...base, assetCode: { type: String, required: true, uppercase: true, trim: true, maxlength: 30 }, name: { type: String, required: true, trim: true, maxlength: 100 }, category: { type: String, required: true, trim: true, maxlength: 50 },
  locationId: { type: ObjectId, ref: 'Location', default: null }, purchaseDate: Date, purchaseCostMinor: { type: Number, min: 0, validate: Number.isInteger }, warrantyExpiry: Date, assignedToStaffId: { type: ObjectId, ref: 'Staff', default: null },
  usefulLifeMonths: { type: Number, min: 1, max: 600, validate: Number.isInteger }, salvageMinor: { type: Number, min: 0, validate: Number.isInteger }, vendorId: { type: ObjectId, default: null }, purchaseOrderId: { type: ObjectId, default: null }, // set when an asset is created from a goods receipt
  status: { type: String, enum: ['active', 'inRepair', 'retired', 'disposed'], default: 'active' }, endReason: String, createdBy: { type: ObjectId, required: true },
  history: { type: [{ _id: false, type: String, by: ObjectId, at: Date, note: String }], default: [] } }, { timestamps: true, optimisticConcurrency: true });
asset.index({ schoolId: 1, assetCode: 1 }, { unique: true }); asset.index({ schoolId: 1, status: 1, category: 1 }); asset.index({ schoolId: 1, warrantyExpiry: 1 });
export const Asset = mongoose.models.Asset || mongoose.model('Asset', asset);

const order = new mongoose.Schema({ ...base, orderNumber: { type: String, required: true }, assetId: { type: ObjectId, default: null }, locationId: { type: ObjectId, default: null }, title: { type: String, required: true, trim: true, maxlength: 150 }, description: { type: String, maxlength: 2000, default: '' },
  category: { type: String, enum: WO_CATEGORIES, default: 'general' }, priority: { type: String, enum: ['low', 'normal', 'high', 'critical'], default: 'normal' }, safetyCritical: { type: Boolean, default: false },
  reportedBy: { type: ObjectId, required: true }, reportedByStaffId: { type: ObjectId, default: null }, assignedTechnicianId: { type: ObjectId, default: null },
  status: { type: String, enum: ['reported', 'triaged', 'assigned', 'inProgress', 'awaitingParts', 'completed', 'verified', 'cancelled'], default: 'reported' }, requiresVerification: { type: Boolean, default: true },
  materials: { type: [{ _id: false, itemId: ObjectId, quantity: Number }], default: [] }, costMinor: { type: Number, min: 0, validate: Number.isInteger }, targetDate: Date, completionNotes: String, completedAt: Date, completedBy: ObjectId,
  verifiedBy: ObjectId, verifiedAt: Date, verificationResult: { type: String, enum: ['pass', 'fail'] }, reopenCount: { type: Number, default: 0 }, escalatedAt: Date,
  history: { type: [{ _id: false, status: String, by: ObjectId, at: Date, note: String }], default: [] } }, { timestamps: true, optimisticConcurrency: true });
order.index({ schoolId: 1, orderNumber: 1 }, { unique: true }); order.index({ schoolId: 1, status: 1, priority: 1, targetDate: 1 }); order.index({ schoolId: 1, assignedTechnicianId: 1, status: 1 }); order.index({ schoolId: 1, reportedBy: 1, createdAt: -1 }); order.index({ schoolId: 1, assetId: 1, status: 1 });
export const WorkOrder = mongoose.models.WorkOrder || mongoose.model('WorkOrder', order);

// Stock is only ever changed by guarded atomic updates that accompany an append-only transaction row.
const item = new mongoose.Schema({ ...base, itemCode: { type: String, required: true, uppercase: true, trim: true, maxlength: 30 }, name: { type: String, required: true, trim: true, maxlength: 100 }, category: { type: String, trim: true, maxlength: 50 },
  unit: { type: String, required: true, trim: true, maxlength: 20 }, reorderLevel: { type: Number, default: 0, min: 0, validate: Number.isInteger }, stock: { type: Number, default: 0, min: 0, validate: Number.isInteger },
  status: { type: String, enum: ['active', 'archived'], default: 'active' }, createdBy: { type: ObjectId, required: true } }, { timestamps: true });
item.index({ schoolId: 1, itemCode: 1 }, { unique: true }); item.index({ schoolId: 1, status: 1 });
export const InventoryItem = mongoose.models.InventoryItem || mongoose.model('InventoryItem', item);

const txn = new mongoose.Schema({ ...base, itemId: { type: ObjectId, required: true }, transactionType: { type: String, enum: ['receive', 'issue', 'return', 'adjust_up', 'adjust_down', 'write_off'], required: true },
  quantity: { type: Number, required: true, min: 1, validate: Number.isInteger }, unitCostMinor: { type: Number, min: 0, validate: Number.isInteger }, locationId: ObjectId, referenceType: { type: String, maxlength: 30 }, referenceId: ObjectId, reason: { type: String, maxlength: 300 },
  balanceAfter: { type: Number, required: true }, recordedBy: { type: ObjectId, required: true }, occurredAt: { type: Date, required: true }, eventKey: String }, { timestamps: { createdAt: 'recordedAt', updatedAt: false } });
txn.index({ schoolId: 1, itemId: 1, occurredAt: -1 }); txn.index({ schoolId: 1, referenceType: 1, referenceId: 1 });
txn.index({ schoolId: 1, eventKey: 1 }, { unique: true, partialFilterExpression: { eventKey: { $type: 'string' } }, name: 'inventory_event_key' });
export const InventoryTransaction = mongoose.models.InventoryTransaction || mongoose.model('InventoryTransaction', txn);

const check = new mongoose.Schema({ ...base, locationId: { type: ObjectId, default: null }, checkType: { type: String, enum: ['hygiene', 'temperature', 'stock', 'food_safety', 'cleanliness'], required: true },
  checklist: [{ _id: false, item: { type: String, maxlength: 120 }, ok: Boolean, note: { type: String, maxlength: 200 } }], issues: { type: String, maxlength: 1000 }, recordedBy: { type: ObjectId, required: true }, reviewedBy: ObjectId, reviewedAt: Date, reviewNote: String,
  occurredAt: { type: Date, required: true }, status: { type: String, enum: ['submitted', 'passed', 'failed', 'correctiveActionRequired', 'closed'], default: 'submitted' }, hasFailures: { type: Boolean, default: false } }, { timestamps: true });
check.index({ schoolId: 1, occurredAt: -1 }); check.index({ schoolId: 1, status: 1 });
export const CanteenCheck = mongoose.models.CanteenCheck || mongoose.model('CanteenCheck', check);
