import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams } from '../../shared/validation/common.js';

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM (24h)');
const reg = z.string().trim().regex(/^[A-Za-z0-9 -]{4,20}$/, 'Registration number: 4-20 letters, digits, spaces or hyphens');
const note = z.string().trim().min(3).max(500);

export const vehicleBody = z.object({ registrationNumber: reg, type: z.enum(['bus', 'van', 'other']).optional(), capacity: z.number().int().min(1).max(100), make: z.string().trim().max(40).optional(), model: z.string().trim().max(40).optional(),
  registrationExpiry: dateOnly.optional(), insuranceExpiry: dateOnly.optional(), fitnessExpiry: dateOnly.optional(), permitExpiry: dateOnly.optional(), odometerKm: z.number().min(0).max(5_000_000).optional() }).strict();
export const vehicleUpdate = z.object({ type: z.enum(['bus', 'van', 'other']).optional(), capacity: z.number().int().min(1).max(100).optional(), make: z.string().trim().max(40).optional(), model: z.string().trim().max(40).optional(),
  registrationExpiry: dateOnly.optional(), insuranceExpiry: dateOnly.optional(), fitnessExpiry: dateOnly.optional(), permitExpiry: dateOnly.optional(), status: z.enum(['active', 'maintenance', 'retired']).optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const vehicleList = z.object({ ...listQueryShape, status: z.enum(['active', 'maintenance', 'retired']).optional() }).strict();
export const complianceQuery = z.object({ days: z.string().regex(/^\d{1,3}$/).optional() }).strict();
export const maintenanceBody = z.object({ type: z.string().trim().min(3).max(60), dueDate: dateOnly.optional(), dueKm: z.number().min(0).optional(), notes: z.string().trim().max(500).optional() }).strict().refine((v) => v.dueDate || v.dueKm !== undefined, 'Provide a due date or a due odometer reading');
export const maintenanceDone = z.object({ odometerKm: z.number().min(0).optional(), notes: z.string().trim().max(500).optional() }).strict();
export const maintenanceParams = z.object({ id: objectId, maintenanceId: objectId }).strict();

const stop = z.object({ id: objectId.optional(), name: z.string().trim().min(2).max(80), offsetMinutes: z.number().int().min(0).max(240).optional() }).strict();
const weekdays = z.array(z.number().int().min(0).max(6)).min(1).max(7).refine((a) => new Set(a).size === a.length, 'Duplicate days');
const code = z.string().trim().regex(/^[A-Za-z0-9_-]{2,20}$/, 'Letters, digits, - and _ (2-20)');
export const routeBody = z.object({ name: z.string().trim().min(2).max(80), code, direction: z.enum(['pickup', 'drop']), startTime: hhmm, durationMinutes: z.number().int().min(5).max(240), weekdays: weekdays.optional(), stops: z.array(stop.omit({ id: true }).strict()).min(1).max(60) }).strict();
export const routeUpdate = z.object({ name: z.string().trim().min(2).max(80).optional(), startTime: hhmm.optional(), durationMinutes: z.number().int().min(5).max(240).optional(), weekdays: weekdays.optional(), stops: z.array(stop).min(1).max(60).optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const routeList = z.object({ ...listQueryShape, direction: z.enum(['pickup', 'drop']).optional(), status: z.enum(['active', 'archived']).optional() }).strict();

const leg = z.object({ routeId: objectId, stopId: objectId }).strict();
export const assignmentBody = z.object({ studentId: objectId, academicSessionId: objectId, pickup: leg.optional(), drop: leg.optional() }).strict().refine((v) => v.pickup || v.drop, 'Provide a pickup and/or a drop route');
export const assignmentList = z.object({ ...listQueryShape, studentId: objectId.optional(), routeId: objectId.optional(), status: z.enum(['active', 'ended']).optional() }).strict();

export const tripBody = z.object({ routeId: objectId, vehicleId: objectId, driverStaffId: objectId, conductorStaffId: objectId.optional(), tripDate: dateOnly }).strict();
export const tripList = z.object({ ...listQueryShape, tripDate: dateOnly.optional(), status: z.enum(['scheduled', 'dispatched', 'completed', 'cancelled']).optional(), routeId: objectId.optional(), reconciliation: z.enum(['pending', 'unresolved', 'resolved']).optional() }).strict();
export const dispatchBody = z.object({ odometerStart: z.number().min(0).max(5_000_000) }).strict();
export const completeBody = z.object({ odometerEnd: z.number().min(0).max(5_000_000), fuelLitres: z.number().min(0).max(500).optional() }).strict();
export const substituteBody = z.object({ staffId: objectId, reason: note }).strict();
export const cancelBody = z.object({ reason: note }).strict();
export const addPassengerBody = z.object({ studentId: objectId, stopId: objectId.optional() }).strict();

const handover = z.object({ toType: z.enum(['guardian', 'authorized_pickup', 'school']), personName: z.string().trim().min(2).max(100).optional(), guardianId: objectId.optional(), pickupAuthorizationId: objectId.optional() }).strict();
export const eventBody = z.object({ studentId: objectId, type: z.enum(['boarded', 'pickup_absent', 'dropped_off', 'handover_confirmed', 'not_handed_over', 'missed_pickup']), stopId: objectId.optional(), handover: handover.optional(), method: z.enum(['manual', 'authorized_list_match', 'guardian_known', 'otp']).default('manual'), note: note.optional(), eventKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional() }).strict();
export const passengerParams = z.object({ id: objectId, studentId: objectId }).strict();
export const sweepBody = z.object({ items: z.array(z.object({ code: z.string().trim().min(2).max(40), label: z.string().trim().max(100).optional(), ok: z.boolean() }).strict()).min(1).max(30), notes: z.string().trim().max(500).optional() }).strict();
export const resolveBody = z.object({ resolution: z.enum(['guardian_collected', 'returned_to_school', 'located_safe', 'absent_confirmed']), note: z.string().trim().min(5).max(500), personName: z.string().trim().min(2).max(100).optional() }).strict()
  .refine((v) => v.resolution !== 'guardian_collected' || v.personName, 'Name the guardian or person who collected the child');
export const reviewBody = z.object({ outcome: z.enum(['approved', 'flagged']), notes: z.string().trim().max(500).optional() }).strict().refine((v) => v.outcome === 'approved' || v.notes, 'Explain why the trip is flagged');

export const inspectionBody = z.object({ vehicleId: objectId, tripId: objectId.optional(), type: z.enum(['pre_trip', 'post_trip', 'periodic']), items: z.array(z.object({ code: z.string().trim().min(2).max(40), label: z.string().trim().max(100).optional(), result: z.enum(['pass', 'fail', 'na']), note: z.string().trim().max(300).optional() }).strict()).min(1).max(40), odometerKm: z.number().min(0).max(5_000_000).optional(), notes: z.string().trim().max(500).optional() }).strict()
  .refine((v) => v.type !== 'pre_trip' || v.tripId, 'A pre-trip inspection belongs to a trip');
export const inspectionList = z.object({ ...listQueryShape, vehicleId: objectId.optional(), result: z.enum(['pass', 'pass_with_defects', 'fail_critical']).optional(), tripId: objectId.optional() }).strict();
export const clearBody = z.object({ note: z.string().trim().min(5).max(500) }).strict();
export const incidentBody = z.object({ type: z.enum(['breakdown', 'defect', 'accident', 'behaviour', 'medical', 'delay', 'safety', 'other']), severity: z.enum(['low', 'medium', 'high', 'emergency']), description: z.string().trim().min(5).max(2000), tripId: objectId.optional(), vehicleId: objectId.optional(), studentIds: z.array(objectId).max(20).optional() }).strict();
export const incidentList = z.object({ ...listQueryShape, status: z.enum(['open', 'acknowledged', 'resolved']).optional(), severity: z.enum(['low', 'medium', 'high', 'emergency']).optional(), tripId: objectId.optional() }).strict();
export const resolveIncidentBody = z.object({ resolution: z.string().trim().min(5).max(500) }).strict();
export const reportQuery = z.object({ from: dateOnly, to: dateOnly }).strict().refine((v) => v.to >= v.from, 'to must not be before from').refine((v) => (v.to - v.from) / 86400000 <= 92, 'Range cannot exceed 92 days');
export { idParams };
