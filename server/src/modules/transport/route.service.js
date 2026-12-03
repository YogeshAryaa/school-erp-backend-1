import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { AcademicSession } from '../academicSessions/model.js';
import { Enrollment } from '../enrollments/model.js';
import { Student } from '../students/model.js';
import { TransportRoute, StudentTransportAssignment, TripAssignment } from './model.js';

const invalid = (path, message) => AppError.validation([{ location: 'body', path, message }]);

export const listRoutes = async (schoolId, q) => { const { items, meta } = await listScoped(TransportRoute, schoolId, q, { filterFields: ['direction', 'status'], searchFields: ['name', 'code'], sortFields: ['name', 'code', 'startTime'], defaultSort: 'name' }); return { data: { routes: items }, meta }; };
export const getRoute = async (schoolId, id) => ({ data: { route: (await getOr404(TransportRoute, schoolId, id, 'Route')).toObject() } });

export async function createRoute(schoolId, actorId, body, ctx) {
  const r = await TransportRoute.create({ ...body, weekdays: body.weekdays ?? [1, 2, 3, 4, 5, 6], schoolId, stops: body.stops.map((s, i) => ({ name: s.name, sequence: i + 1, offsetMinutes: s.offsetMinutes ?? 0 })) });
  await recordAudit(ctx, { schoolId, actorId, action: 'transport_routes.create', resourceType: 'transport_route', resourceId: r._id, changes: { code: r.code, stops: r.stops.length } });
  return { data: { route: r.toObject() } };
}
/** Stops keep their ids so assignments stay valid. A stop that children are assigned to cannot be removed. */
export async function updateRoute(schoolId, actorId, id, body, ctx) {
  const r = await getOr404(TransportRoute, schoolId, id, 'Route');
  if (r.status !== 'active') throw AppError.conflict('Archived routes are read-only.', 'INVALID_STATE_TRANSITION');
  const before = r.toObject();
  if (body.stops) {
    const existing = new Map(r.stops.map((s) => [String(s._id), s]));
    const keep = new Set();
    const next = body.stops.map((s, i) => {
      if (s.id) { if (!existing.has(String(s.id))) throw invalid(`stops.${i}.id`, 'Unknown stop'); keep.add(String(s.id)); return { _id: s.id, name: s.name, sequence: i + 1, offsetMinutes: s.offsetMinutes ?? existing.get(String(s.id)).offsetMinutes }; }
      return { name: s.name, sequence: i + 1, offsetMinutes: s.offsetMinutes ?? 0 };
    });
    const removed = [...existing.keys()].filter((k) => !keep.has(k));
    if (removed.length && await StudentTransportAssignment.exists({ schoolId, status: 'active', $or: [{ pickupStopId: { $in: removed } }, { dropStopId: { $in: removed } }] })) throw AppError.conflict('Children are assigned to a stop you are removing. Reassign them first.', 'HAS_ACTIVE_CHILDREN');
    r.stops = next;
  }
  for (const k of ['name', 'startTime', 'durationMinutes', 'weekdays']) if (body[k] !== undefined) r[k] = body[k];
  await r.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'transport_routes.update', resourceType: 'transport_route', resourceId: id, changes: changedFields(before, r.toObject(), ['name', 'startTime', 'durationMinutes', 'weekdays', 'stops']) });
  return { data: { route: r.toObject() } };
}
export async function archiveRoute(schoolId, actorId, id, ctx) {
  const r = await getOr404(TransportRoute, schoolId, id, 'Route');
  if (await StudentTransportAssignment.exists({ schoolId, status: 'active', $or: [{ pickupRouteId: r._id }, { dropRouteId: r._id }] })) throw AppError.conflict('Children are assigned to this route.', 'HAS_ACTIVE_CHILDREN');
  if (await TripAssignment.exists({ schoolId, routeId: r._id, status: { $in: ['scheduled', 'dispatched'] } })) throw AppError.conflict('This route has scheduled or running trips.', 'HAS_ACTIVE_CHILDREN');
  r.status = 'archived'; await r.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'transport_routes.archive', resourceType: 'transport_route', resourceId: id });
  return { data: { route: r.toObject() } };
}
async function checkLeg(schoolId, leg, direction, path) {
  const route = await TransportRoute.findOne({ _id: leg.routeId, schoolId, status: 'active' }).lean();
  if (!route) throw invalid(`${path}.routeId`, 'Route does not exist in this school');
  if (route.direction !== direction) throw invalid(`${path}.routeId`, `A ${direction} assignment needs a ${direction} route`);
  if (!route.stops.some((s) => String(s._id) === String(leg.stopId))) throw invalid(`${path}.stopId`, 'Stop does not belong to that route');
}
export const listAssignments = async (schoolId, q) => { const extra = q.routeId ? { $or: [{ pickupRouteId: q.routeId }, { dropRouteId: q.routeId }] } : {}; const { items, meta } = await listScoped(StudentTransportAssignment, schoolId, q, { filterFields: ['studentId', 'status'], sortFields: ['createdAt'], defaultSort: '-createdAt', extra }); return { data: { assignments: items }, meta }; };
export async function createAssignment(schoolId, actorId, body, ctx) {
  const session = await AcademicSession.findOne({ _id: body.academicSessionId, schoolId }).lean();
  if (!session || ['closed', 'archived'].includes(session.status)) throw invalid('academicSessionId', 'Academic session does not exist or is closed');
  if (!(await Student.exists({ _id: body.studentId, schoolId, status: 'active' }))) throw invalid('studentId', 'Student does not exist or is not active');
  if (!(await Enrollment.exists({ schoolId, studentId: body.studentId, academicSessionId: body.academicSessionId, status: 'active' }))) throw invalid('studentId', 'Student is not enrolled in this session');
  if (body.pickup) await checkLeg(schoolId, body.pickup, 'pickup', 'pickup');
  if (body.drop) await checkLeg(schoolId, body.drop, 'drop', 'drop');
  let a;
  try { a = await StudentTransportAssignment.create({ schoolId, studentId: body.studentId, academicSessionId: body.academicSessionId, pickupRouteId: body.pickup?.routeId, pickupStopId: body.pickup?.stopId, dropRouteId: body.drop?.routeId, dropStopId: body.drop?.stopId, createdBy: actorId }); }
  catch (err) { if (err.code === 11000) throw AppError.conflict('This student already has an active transport assignment. End it first.', 'ALREADY_ASSIGNED'); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'student_transport.assign', resourceType: 'student_transport_assignment', resourceId: a._id, changes: { studentId: String(body.studentId) } });
  return { data: { assignment: a.toObject() } };
}
export async function endAssignment(schoolId, actorId, id, ctx) {
  const a = await StudentTransportAssignment.findOneAndUpdate({ _id: id, schoolId, status: 'active' }, { $set: { status: 'ended', endDate: new Date() } }, { new: true });
  if (!a) throw AppError.notFound('Active assignment not found.');
  await recordAudit(ctx, { schoolId, actorId, action: 'student_transport.end', resourceType: 'student_transport_assignment', resourceId: id });
  return { data: { assignment: a.toObject() } };
}
