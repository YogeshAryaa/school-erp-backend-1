import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const base = { schoolId: { type: ObjectId, ref: 'School', required: true } };
const hhmm = { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/ };

const vehicle = new mongoose.Schema({ ...base, registrationNumber: { type: String, required: true, uppercase: true, trim: true, maxlength: 20 }, type: { type: String, enum: ['bus', 'van', 'other'], default: 'bus' },
  capacity: { type: Number, required: true, min: 1, max: 100 }, make: { type: String, maxlength: 40 }, model: { type: String, maxlength: 40 },
  registrationExpiry: Date, insuranceExpiry: Date, fitnessExpiry: Date, permitExpiry: Date, odometerKm: { type: Number, default: 0, min: 0 },
  status: { type: String, enum: ['active', 'maintenance', 'retired'], default: 'active' }, createdBy: { type: ObjectId, required: true } }, { timestamps: true, optimisticConcurrency: true });
vehicle.index({ schoolId: 1, registrationNumber: 1 }, { unique: true });
export const Vehicle = mongoose.models.Vehicle || mongoose.model('Vehicle', vehicle);

const maintenance = new mongoose.Schema({ ...base, vehicleId: { type: ObjectId, required: true }, type: { type: String, required: true, maxlength: 60 }, dueDate: Date, dueKm: Number, status: { type: String, enum: ['scheduled', 'done', 'cancelled'], default: 'scheduled' },
  completedAt: Date, completedBy: ObjectId, odometerKm: Number, notes: { type: String, maxlength: 500 }, createdBy: { type: ObjectId, required: true } }, { timestamps: true });
maintenance.index({ schoolId: 1, vehicleId: 1, status: 1, dueDate: 1 });
export const VehicleMaintenance = mongoose.models.VehicleMaintenance || mongoose.model('VehicleMaintenance', maintenance);

const route = new mongoose.Schema({ ...base, name: { type: String, required: true, trim: true, maxlength: 80 }, code: { type: String, required: true, uppercase: true, trim: true, maxlength: 20 },
  direction: { type: String, enum: ['pickup', 'drop'], required: true }, // pickup: homes -> school; drop: school -> homes
  startTime: { ...hhmm, required: true }, durationMinutes: { type: Number, required: true, min: 5, max: 240 }, weekdays: { type: [Number], default: [1, 2, 3, 4, 5, 6] },
  stops: { type: [{ name: { type: String, required: true, maxlength: 80 }, sequence: { type: Number, required: true }, offsetMinutes: { type: Number, default: 0, min: 0 } }], validate: [(a) => a.length >= 1 && a.length <= 60, '1 to 60 stops'] },
  status: { type: String, enum: ['active', 'archived'], default: 'active' } }, { timestamps: true, optimisticConcurrency: true });
route.index({ schoolId: 1, code: 1 }, { unique: true });
export const TransportRoute = mongoose.models.TransportRoute || mongoose.model('TransportRoute', route);

const assignment = new mongoose.Schema({ ...base, studentId: { type: ObjectId, ref: 'Student', required: true }, academicSessionId: { type: ObjectId, required: true },
  pickupRouteId: ObjectId, pickupStopId: ObjectId, dropRouteId: ObjectId, dropStopId: ObjectId, status: { type: String, enum: ['active', 'ended'], default: 'active' }, startDate: { type: Date, default: () => new Date() }, endDate: Date, createdBy: { type: ObjectId, required: true } }, { timestamps: true });
assignment.index({ schoolId: 1, studentId: 1, academicSessionId: 1 }, { unique: true, partialFilterExpression: { status: 'active' }, name: 'one_active_transport_assignment' });
assignment.index({ schoolId: 1, pickupRouteId: 1, status: 1 }); assignment.index({ schoolId: 1, dropRouteId: 1, status: 1 });
export const StudentTransportAssignment = mongoose.models.StudentTransportAssignment || mongoose.model('StudentTransportAssignment', assignment);

const trip = new mongoose.Schema({ ...base, routeId: { type: ObjectId, ref: 'TransportRoute', required: true }, vehicleId: { type: ObjectId, ref: 'Vehicle', required: true },
  driverStaffId: { type: ObjectId, ref: 'Staff', required: true }, conductorStaffId: { type: ObjectId, ref: 'Staff', default: null },
  tripDate: { type: Date, required: true }, direction: { type: String, enum: ['pickup', 'drop'], required: true }, plannedStart: { type: Date, required: true }, plannedEnd: { type: Date, required: true },
  status: { type: String, enum: ['scheduled', 'dispatched', 'completed', 'cancelled'], default: 'scheduled' },
  departedAt: Date, completedAt: Date, odometerStart: Number, odometerEnd: Number, fuelLitres: Number,
  reconciliation: { type: String, enum: ['pending', 'unresolved', 'resolved'], default: 'pending' }, unresolvedSince: Date, escalationLevel: { type: Number, default: 0 }, escalatedAt: Date,
  conductorHistory: { type: [{ _id: false, fromStaffId: ObjectId, toStaffId: ObjectId, reason: String, by: ObjectId, at: Date }], default: [] },
  review: { outcome: { type: String, enum: ['approved', 'flagged'] }, notes: String, by: ObjectId, at: Date }, cancelReason: String, createdBy: { type: ObjectId, required: true } }, { timestamps: true, optimisticConcurrency: true });
trip.index({ schoolId: 1, routeId: 1, tripDate: 1 }, { unique: true, partialFilterExpression: { status: { $in: ['scheduled', 'dispatched', 'completed'] } }, name: 'one_trip_per_route_per_day' });
trip.index({ schoolId: 1, vehicleId: 1, plannedStart: 1 }); trip.index({ schoolId: 1, driverStaffId: 1, plannedStart: 1 }); trip.index({ schoolId: 1, conductorStaffId: 1, plannedStart: 1 });
trip.index({ schoolId: 1, status: 1, reconciliation: 1 });
export const TripAssignment = mongoose.models.TripAssignment || mongoose.model('TripAssignment', trip);

export const PASSENGER_STATES = ['expected', 'boarded', 'absent', 'dropped_pending_handover', 'completed', 'exception', 'resolved'];
const passenger = new mongoose.Schema({ ...base, tripId: { type: ObjectId, required: true }, studentId: { type: ObjectId, required: true }, stopId: { type: ObjectId, default: null }, // null = school
  state: { type: String, enum: PASSENGER_STATES, default: 'expected' }, handoverRequired: { type: Boolean, default: false }, addedLate: { type: Boolean, default: false },
  exception: { type: { type: String }, raisedAt: Date, resolvedAt: Date, resolvedBy: ObjectId, resolution: String, note: String } }, { timestamps: true });
passenger.index({ tripId: 1, studentId: 1 }, { unique: true });
passenger.index({ schoolId: 1, tripId: 1, state: 1 });
export const TripPassenger = mongoose.models.TripPassenger || mongoose.model('TripPassenger', passenger);

// Append-only passenger event log: safety history is never edited or deleted.
const event = new mongoose.Schema({ ...base, tripId: { type: ObjectId, required: true }, studentId: { type: ObjectId, required: true },
  type: { type: String, enum: ['boarded', 'pickup_absent', 'dropped_off', 'handover_confirmed', 'not_handed_over', 'missed_pickup', 'exception_resolved'], required: true },
  stopId: { type: ObjectId, default: null }, at: { type: Date, required: true }, recordedByStaffId: { type: ObjectId, default: null }, recordedByUserId: { type: ObjectId, required: true },
  method: { type: String, enum: ['manual', 'authorized_list_match', 'guardian_known', 'otp', 'supervisor'], required: true },
  handover: { toType: { type: String, enum: ['guardian', 'authorized_pickup', 'school'] }, personName: String, guardianId: ObjectId, pickupAuthorizationId: ObjectId },
  note: { type: String, maxlength: 500 }, eventKey: String }, { timestamps: { createdAt: 'recordedAt', updatedAt: false } });
event.index({ tripId: 1, studentId: 1, at: 1 });
event.index({ tripId: 1, studentId: 1, type: 1 }, { unique: true, partialFilterExpression: { type: { $in: ['boarded', 'pickup_absent', 'dropped_off', 'handover_confirmed'] } }, name: 'one_milestone_event_per_student_per_trip' });
event.index({ tripId: 1, eventKey: 1 }, { unique: true, partialFilterExpression: { eventKey: { $type: 'string' } }, name: 'event_key_idempotency' });
export const PassengerEvent = mongoose.models.PassengerEvent || mongoose.model('PassengerEvent', event);

const inspection = new mongoose.Schema({ ...base, vehicleId: { type: ObjectId, required: true }, tripId: { type: ObjectId, default: null }, type: { type: String, enum: ['pre_trip', 'post_trip', 'periodic'], required: true }, inspectedOn: { type: Date, required: true },
  inspectorStaffId: { type: ObjectId, required: true }, items: [{ _id: false, code: String, label: String, safetyCritical: Boolean, result: { type: String, enum: ['pass', 'fail', 'na'] }, note: String }],
  result: { type: String, enum: ['pass', 'pass_with_defects', 'fail_critical'], required: true }, odometerKm: Number, notes: String,
  clearedBy: ObjectId, clearedAt: Date, clearanceNote: String, submittedBy: { type: ObjectId, required: true } }, { timestamps: true });
inspection.index({ schoolId: 1, vehicleId: 1, inspectedOn: -1 }); inspection.index({ schoolId: 1, tripId: 1, type: 1 });
export const VehicleInspection = mongoose.models.VehicleInspection || mongoose.model('VehicleInspection', inspection);

const sweep = new mongoose.Schema({ ...base, tripId: { type: ObjectId, required: true }, byStaffId: { type: ObjectId, required: true }, byUserId: { type: ObjectId, required: true }, at: { type: Date, required: true },
  items: [{ _id: false, code: String, label: String, ok: Boolean }], allClear: { type: Boolean, required: true }, notes: String }, { timestamps: { createdAt: 'recordedAt', updatedAt: false } });
sweep.index({ tripId: 1, at: -1 });
export const BusSweep = mongoose.models.BusSweep || mongoose.model('BusSweep', sweep);

const incident = new mongoose.Schema({ ...base, tripId: { type: ObjectId, default: null }, vehicleId: { type: ObjectId, default: null }, type: { type: String, enum: ['breakdown', 'defect', 'accident', 'behaviour', 'medical', 'delay', 'safety', 'other'], required: true },
  severity: { type: String, enum: ['low', 'medium', 'high', 'emergency'], required: true }, description: { type: String, required: true, maxlength: 2000 }, studentIds: { type: [ObjectId], default: [] },
  status: { type: String, enum: ['open', 'acknowledged', 'resolved'], default: 'open' }, reportedBy: { type: ObjectId, required: true }, acknowledgedBy: ObjectId, acknowledgedAt: Date, resolvedBy: ObjectId, resolvedAt: Date, resolution: String, system: { type: Boolean, default: false } }, { timestamps: true });
incident.index({ schoolId: 1, status: 1, severity: 1, createdAt: -1 }); incident.index({ schoolId: 1, tripId: 1 });
export const TransportIncident = mongoose.models.TransportIncident || mongoose.model('TransportIncident', incident);
