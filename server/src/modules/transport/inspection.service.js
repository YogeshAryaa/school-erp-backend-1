import { AppError } from '../../shared/errors/AppError.js';
import { listScoped } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { hasPermission } from '../permissions/service.js';
import { Vehicle, TripAssignment, VehicleInspection } from './model.js';
import { inspectionProblems, inspectionResult, normaliseItems, DEFAULT_CHECKLIST } from './rules.js';
import { crewMember, ownStaff } from './access.js';
import { raiseTransportAlert, systemIncident } from './alerts.js';

export const checklistTemplate = () => ({ data: { items: DEFAULT_CHECKLIST } });
/**
 * Submits an inspection. The SERVER decides which items are safety-critical and the overall result. A pre-trip inspection belongs to a trip the
 * inspector is crew on (or manages). A failed critical item blocks dispatch until an authorised person clears it, and raises an incident.
 */
export async function submitInspection(schoolId, grants, access, actorId, body, ctx) {
  const me = await ownStaff(schoolId, actorId);
  if (!me) throw AppError.conflict('Your login is not linked to an active staff record.', 'NO_STAFF_RECORD');
  const vehicle = await Vehicle.findOne({ _id: body.vehicleId, schoolId }).lean();
  if (!vehicle) throw AppError.validation([{ location: 'body', path: 'vehicleId', message: 'Vehicle does not exist in this school' }]);
  let trip = null;
  if (body.tripId) {
    trip = await TripAssignment.findOne({ _id: body.tripId, schoolId }).lean();
    if (!trip || String(trip.vehicleId) !== String(vehicle._id)) throw AppError.validation([{ location: 'body', path: 'tripId', message: 'Trip does not exist for this vehicle' }]);
    if (!crewMember(trip, me) && !hasPermission(access.grants, 'transport.inspections.clear')) throw AppError.forbidden('You can only inspect the vehicle for a trip you are crew on.');
    if (!['scheduled', 'dispatched', 'completed'].includes(trip.status)) throw AppError.conflict('That trip was cancelled.', 'INVALID_STATE_TRANSITION');
    if (body.type === 'pre_trip' && trip.status !== 'scheduled') throw AppError.conflict('A pre-trip inspection must be done before the trip leaves.', 'INVALID_STATE_TRANSITION');
  }
  const items = normaliseItems(body.items);
  const problems = inspectionProblems(items);
  if (problems.length) throw AppError.validation(problems.map((message) => ({ location: 'body', path: 'items', message })));
  const result = inspectionResult(items);
  const insp = await VehicleInspection.create({ schoolId, vehicleId: vehicle._id, tripId: trip?._id ?? null, type: body.type, inspectedOn: new Date(), inspectorStaffId: me._id, items, result, odometerKm: body.odometerKm, notes: body.notes, submittedBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'inspections.submit', resourceType: 'vehicle_inspection', resourceId: insp._id, changes: { vehicleId: String(vehicle._id), type: body.type, result } });
  if (result === 'fail_critical') {
    await systemIncident({ schoolId, trip: { _id: trip?._id ?? null, vehicleId: vehicle._id }, actorId, type: 'defect', severity: 'high', description: `A safety-critical inspection item failed on vehicle ${vehicle.registrationNumber}.` });
    if (trip) await raiseTransportAlert({ schoolId, trip, dedupeKey: `inspection:${insp._id}:failed` });
  }
  return { data: { inspection: insp.toObject(), blocksDispatch: result === 'fail_critical' } };
}
export async function listInspections(schoolId, q) {
  const { items, meta } = await listScoped(VehicleInspection, schoolId, q, { filterFields: ['vehicleId', 'result', 'tripId'], sortFields: ['inspectedOn', 'createdAt'], defaultSort: '-inspectedOn' });
  return { data: { inspections: items }, meta };
}
/** Clearing a failed inspection is a deliberate, accountable act by a supervisor who is not the inspector. */
export async function clearInspection(schoolId, actorId, id, { note }, ctx) {
  const insp = await VehicleInspection.findOne({ _id: id, schoolId });
  if (!insp) throw AppError.notFound('Inspection not found.');
  if (insp.result !== 'fail_critical') throw AppError.conflict('Only a failed critical inspection needs clearing.', 'INVALID_STATE_TRANSITION');
  if (insp.clearedAt) throw AppError.conflict('This inspection was already cleared.', 'ALREADY_CLEARED');
  const me = await ownStaff(schoolId, actorId);
  if (me && String(me._id) === String(insp.inspectorStaffId)) throw AppError.forbidden('You cannot clear an inspection you performed.', 'SEPARATION_OF_DUTIES');
  const upd = await VehicleInspection.findOneAndUpdate({ _id: id, schoolId, clearedAt: { $exists: false } }, { $set: { clearedBy: actorId, clearedAt: new Date(), clearanceNote: note } }, { new: true });
  if (!upd) throw AppError.conflict('This inspection was already cleared.', 'ALREADY_CLEARED');
  await recordAudit(ctx, { schoolId, actorId, action: 'inspections.clear', resourceType: 'vehicle_inspection', resourceId: id, reason: note });
  return { data: { inspection: upd.toObject() } };
}
