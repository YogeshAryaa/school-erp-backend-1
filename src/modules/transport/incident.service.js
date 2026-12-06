import { AppError } from '../../shared/errors/AppError.js';
import { listScoped } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { hasPermission } from '../permissions/service.js';
import { Student } from '../students/model.js';
import { Vehicle, TripAssignment, TransportIncident } from './model.js';
import { crewMember, ownStaff, tripVisibility } from './access.js';
import { raiseTransportAlert } from './alerts.js';

/** Any crew member can report on their own trip; an emergency alerts the supervisors immediately (generic text, no details). */
export async function reportIncident(schoolId, grants, access, actorId, body, ctx) {
  const me = await ownStaff(schoolId, actorId);
  let trip = null;
  if (body.tripId) {
    trip = await TripAssignment.findOne({ _id: body.tripId, schoolId }).lean();
    if (!trip) throw AppError.validation([{ location: 'body', path: 'tripId', message: 'Trip does not exist in this school' }]);
    if (!crewMember(trip, me) && !hasPermission(access.grants, 'transport.incidents.manage')) throw AppError.forbidden('You can only report incidents on a trip you are crew on.');
  } else if (!hasPermission(access.grants, 'transport.incidents.manage')) throw AppError.validation([{ location: 'body', path: 'tripId', message: 'Choose the trip this concerns' }]);
  if (body.vehicleId && !(await Vehicle.exists({ _id: body.vehicleId, schoolId }))) throw AppError.validation([{ location: 'body', path: 'vehicleId', message: 'Vehicle does not exist in this school' }]);
  if (body.studentIds?.length && await Student.countDocuments({ _id: { $in: body.studentIds }, schoolId }) !== new Set(body.studentIds.map(String)).size) throw AppError.validation([{ location: 'body', path: 'studentIds', message: 'One or more students do not exist in this school' }]);
  const inc = await TransportIncident.create({ ...body, schoolId, vehicleId: body.vehicleId ?? trip?.vehicleId ?? null, tripId: trip?._id ?? null, studentIds: body.studentIds ?? [], reportedBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'incidents.report', resourceType: 'transport_incident', resourceId: inc._id, changes: { type: inc.type, severity: inc.severity } });
  if (['high', 'emergency'].includes(inc.severity) && trip) await raiseTransportAlert({ schoolId, trip, dedupeKey: `incident:${inc._id}`, leadership: inc.severity === 'emergency' });
  return { data: { incident: inc.toObject() } };
}
/** Supervisors see incidents on trips in their scope plus ones they reported; school-wide sees all. Details (student ids) need incidents.manage. */
export async function listIncidents(schoolId, grants, access, q) {
  const { scope } = await tripVisibility(schoolId, grants);
  if (scope.mode === 'none') return { data: { incidents: [] }, meta: { page: 1, limit: 0, total: 0, totalPages: 0 } };
  const extra = {};
  if (scope.mode === 'filter') { const tripIds = await TripAssignment.find({ schoolId, ...scope.filter }).distinct('_id'); extra.$and = [{ $or: [{ tripId: { $in: tripIds } }, { reportedBy: grants[0].actorId }] }]; }
  const select = hasPermission(access.grants, 'transport.incidents.manage') ? undefined : '-studentIds';
  const { items, meta } = await listScoped(TransportIncident, schoolId, q, { filterFields: ['status', 'severity', 'tripId'], sortFields: ['createdAt', 'severity'], defaultSort: '-createdAt', extra, select });
  return { data: { incidents: items }, meta };
}
async function move(schoolId, actorId, id, from, set, action, ctx, reason) {
  const inc = await TransportIncident.findOneAndUpdate({ _id: id, schoolId, status: { $in: from } }, { $set: set }, { new: true });
  if (!inc) { if (!(await TransportIncident.exists({ _id: id, schoolId }))) throw AppError.notFound('Incident not found.'); throw AppError.conflict('The incident is not in a state that allows this.', 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action, resourceType: 'transport_incident', resourceId: id, reason });
  return { data: { incident: inc.toObject() } };
}
export const acknowledgeIncident = (s, a, id, ctx) => move(s, a, id, ['open'], { status: 'acknowledged', acknowledgedBy: a, acknowledgedAt: new Date() }, 'incidents.acknowledge', ctx);
export const resolveIncident = (s, a, id, { resolution }, ctx) => move(s, a, id, ['open', 'acknowledged'], { status: 'resolved', resolvedBy: a, resolvedAt: new Date(), resolution }, 'incidents.resolve', ctx, resolution);
