import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const base = { schoolId: { type: ObjectId, ref: 'School', required: true } };
export const ID_TYPES = ['aadhaar', 'driving_licence', 'voter_id', 'passport', 'school_id', 'other'];

// Only the TYPE of identity document is kept, never its number.
const visitor = new mongoose.Schema({ ...base, passNumber: { type: String, required: true }, visitorName: { type: String, required: true, trim: true, maxlength: 100 }, phone: { type: String, trim: true, maxlength: 20 }, organization: { type: String, trim: true, maxlength: 100 },
  visitPurpose: { type: String, required: true, trim: true, maxlength: 200 }, hostStaffId: { type: ObjectId, ref: 'Staff', required: true }, visitArea: { type: String, trim: true, maxlength: 80 }, expectedOn: { type: Date, required: true },
  checkInAt: Date, checkOutAt: Date, verificationStatus: { type: String, enum: ['unverified', 'id_checked'], default: 'unverified' }, idType: { type: String, enum: ID_TYPES },
  status: { type: String, enum: ['expected', 'checkedIn', 'checkedOut', 'denied', 'overdue'], default: 'expected' }, deniedReason: String, overdueNotifiedAt: Date,
  recordedBy: { type: ObjectId, required: true }, checkedInBy: ObjectId, checkedOutBy: ObjectId, deniedBy: ObjectId }, { timestamps: true });
visitor.index({ schoolId: 1, passNumber: 1 }, { unique: true });
visitor.index({ schoolId: 1, status: 1, checkInAt: 1 }); visitor.index({ schoolId: 1, expectedOn: -1 });
export const VisitorLog = mongoose.models.VisitorLog || mongoose.model('VisitorLog', visitor);

const vehicleLog = new mongoose.Schema({ ...base, vehicleNumber: { type: String, required: true, uppercase: true }, vehicleType: { type: String, enum: ['car', 'two_wheeler', 'van', 'bus', 'truck', 'other'], default: 'other' }, driverName: { type: String, trim: true, maxlength: 100 },
  purpose: { type: String, required: true, trim: true, maxlength: 200 }, entryAt: { type: Date, required: true }, exitAt: Date, status: { type: String, enum: ['inside', 'exited'], default: 'inside' }, recordedBy: { type: ObjectId, required: true }, exitRecordedBy: ObjectId,
  retainUntil: { type: Date, required: true } }, { timestamps: true });
vehicleLog.index({ schoolId: 1, vehicleNumber: 1 }, { unique: true, partialFilterExpression: { status: 'inside' }, name: 'one_open_entry_per_vehicle' });
vehicleLog.index({ schoolId: 1, entryAt: -1 }); vehicleLog.index({ retainUntil: 1 }, { expireAfterSeconds: 0 }); // limited retention
export const VehicleEntryLog = mongoose.models.VehicleEntryLog || mongoose.model('VehicleEntryLog', vehicleLog);

const incident = new mongoose.Schema({ ...base, incidentNumber: { type: String, required: true }, incidentType: { type: String, enum: ['trespass', 'theft', 'fight', 'unauthorized_pickup_attempt', 'suspicious_person', 'safety_hazard', 'other'], required: true },
  location: { type: String, trim: true, maxlength: 120 }, occurredAt: { type: Date, required: true }, restrictedDescription: { type: String, required: true, maxlength: 4000 },
  involvedPeople: { type: [{ _id: false, kind: { type: String, enum: ['student', 'staff', 'visitor', 'other'] }, refId: ObjectId, label: { type: String, maxlength: 100 } }], default: [] },
  evidenceDocumentIds: { type: [ObjectId], default: [] }, reportedBy: { type: ObjectId, required: true }, assignedReviewerStaffId: { type: ObjectId, default: null }, assignedReviewerUserId: { type: ObjectId, default: null },
  status: { type: String, enum: ['reported', 'assigned', 'underInvestigation', 'escalated', 'resolved', 'closed'], default: 'reported' }, resolution: String, system: { type: Boolean, default: false },
  history: { type: [{ _id: false, status: String, by: ObjectId, at: Date, note: String }], default: [] } }, { timestamps: true, optimisticConcurrency: true });
incident.index({ schoolId: 1, incidentNumber: 1 }, { unique: true }); incident.index({ schoolId: 1, status: 1, createdAt: -1 }); incident.index({ schoolId: 1, reportedBy: 1, createdAt: -1 });
export const SecurityIncident = mongoose.models.SecurityIncident || mongoose.model('SecurityIncident', incident);

const release = new mongoose.Schema({ ...base, studentId: { type: ObjectId, ref: 'Student', required: true }, result: { type: String, enum: ['released', 'denied'], required: true },
  receiver: { type: { type: String, enum: ['authorized_pickup', 'guardian', 'other'] }, pickupAuthorizationId: ObjectId, guardianId: ObjectId, personName: String },
  method: { type: String, enum: ['authorized_list_match', 'guardian_known', 'otp'] }, note: String, at: { type: Date, required: true }, recordedBy: { type: ObjectId, required: true }, eventKey: String, incidentId: ObjectId }, { timestamps: true });
release.index({ schoolId: 1, studentId: 1, at: -1 }); release.index({ schoolId: 1, at: -1 });
release.index({ schoolId: 1, eventKey: 1 }, { unique: true, partialFilterExpression: { eventKey: { $type: 'string' } }, name: 'pickup_event_key' });
export const PickupRelease = mongoose.models.PickupRelease || mongoose.model('PickupRelease', release);
