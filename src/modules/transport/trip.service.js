import { AppError } from '../../shared/errors/AppError.js';
import { listScoped } from '../../shared/database/scoped.js';
import { localDateString, toUtcMidnight, schoolToday, addDays } from '../../shared/utils/dates.js';
import { recordAudit } from '../audit/service.js';
import { hasPermission } from '../permissions/service.js';
import { Staff } from '../staff/model.js';
import { StaffCredential } from '../staff/records.model.js';
import { JobRole } from '../jobRoles/model.js';
import { Student } from '../students/model.js';
import { SchoolClass } from '../classes/model.js';
import { Guardian, StudentGuardian } from '../guardians/model.js';
import { PickupAuthorization } from '../students/pickup.model.js';
import { LeaveRequest } from '../hr/model.js';
import { hrContext, ymd } from '../hr/context.js';
import { zonedToUtc } from '../hr/rules.js';
import { School } from '../schools/model.js';
import { notifyStudentsAudience } from '../notifications/service.js';
import { Vehicle, TransportRoute, StudentTransportAssignment, TripAssignment, TripPassenger, PassengerEvent, VehicleInspection, BusSweep } from './model.js';
import { SWEEP_CHECKLIST, dispatchBlockers, escalationLevelFor, eventProblems, handoverRequired, nextPassengerState, reconcileTrip, runsOn, tripWindow, windowsOverlap } from './rules.js';
import { crewMember, isConductor, isDriver, loadTrip, ownStaff, tripVisibility } from './access.js';
import { raiseTransportAlert, systemIncident } from './alerts.js';

const emptyPage = { page: 1, limit: 0, total: 0, totalPages: 0 };
const invalid = (path, message) => AppError.validation([{ location: 'body', path, message }]);
const ACTIVE = ['scheduled', 'dispatched'];

// ---------------------------------------------------------------- roster
async function buildRoster(schoolId, trip, route, settings) {
  const leg = route.direction === 'pickup' ? 'pickup' : 'drop';
  const assigns = await StudentTransportAssignment.find({ schoolId, status: 'active', [`${leg}RouteId`]: route._id }).lean();
  const students = await Student.find({ schoolId, _id: { $in: assigns.map((a) => a.studentId) }, status: 'active' }).select('current').lean();
  const grade = new Map((await SchoolClass.find({ schoolId, _id: { $in: students.map((s) => s.current?.classId).filter(Boolean) } }).select('gradeLevel').lean()).map((c) => [String(c._id), c.gradeLevel]));
  const byStudent = new Map(students.map((s) => [String(s._id), s]));
  const max = settings.handoverRequiredUpToGrade ?? 5;
  const docs = assigns.filter((a) => byStudent.has(String(a.studentId))).map((a) => ({ schoolId, tripId: trip._id, studentId: a.studentId, stopId: a[`${leg}StopId`],
    handoverRequired: route.direction === 'drop' && handoverRequired(grade.get(String(byStudent.get(String(a.studentId)).current?.classId)), max) }));
  if (docs.length) await TripPassenger.insertMany(docs, { ordered: false }).catch((err) => { if (!(err.writeErrors ?? []).every((w) => (w.err?.code ?? w.code) === 11000) && err.code !== 11000) throw err; });
  return docs.length;
}
async function assertCrew(schoolId, staffId, path, label) {
  const s = await Staff.findOne({ _id: staffId, schoolId, status: 'active' }).select('jobRoleId').lean();
  if (!s) throw invalid(path, `${label} does not exist or is not active`);
  if (!(await JobRole.exists({ _id: s.jobRoleId, schoolId, category: 'transport' }))) throw invalid(path, `${label} must hold a transport job role`);
}

export async function createTrip(schoolId, actorId, body, ctx) {
  const [route, vehicle] = await Promise.all([TransportRoute.findOne({ _id: body.routeId, schoolId, status: 'active' }).lean(), Vehicle.findOne({ _id: body.vehicleId, schoolId, status: 'active' }).lean()]);
  if (!route) throw invalid('routeId', 'Route does not exist or is archived'); if (!vehicle) throw invalid('vehicleId', 'Vehicle does not exist or is not active');
  if (!runsOn(route, body.tripDate.getUTCDay())) throw invalid('tripDate', 'This route does not run on that day of the week');
  await assertCrew(schoolId, body.driverStaffId, 'driverStaffId', 'The driver');
  if (body.conductorStaffId) { if (String(body.conductorStaffId) === String(body.driverStaffId)) throw invalid('conductorStaffId', 'The conductor must be a different person'); await assertCrew(schoolId, body.conductorStaffId, 'conductorStaffId', 'The conductor'); }
  const hr = await hrContext(schoolId);
  const plannedStart = zonedToUtc(ymd(body.tripDate), route.startTime, hr.tz); const win = tripWindow(plannedStart, route.durationMinutes);
  const clash = await TripAssignment.find({ schoolId, status: { $in: ACTIVE }, plannedStart: { $lt: win.end }, plannedEnd: { $gt: win.start },
    $or: [{ vehicleId: vehicle._id }, { driverStaffId: body.driverStaffId }, ...(body.conductorStaffId ? [{ conductorStaffId: body.conductorStaffId }, { driverStaffId: body.conductorStaffId }] : []), { conductorStaffId: body.driverStaffId }] }).select('vehicleId driverStaffId conductorStaffId').lean();
  if (clash.length) { const what = clash.some((c) => String(c.vehicleId) === String(vehicle._id)) ? 'vehicle' : 'driver or conductor'; throw AppError.conflict(`The ${what} is already assigned to an overlapping trip.`, 'TRIP_CONFLICT'); }
  let trip;
  try { trip = await TripAssignment.create({ schoolId, routeId: route._id, vehicleId: vehicle._id, driverStaffId: body.driverStaffId, conductorStaffId: body.conductorStaffId ?? null, tripDate: body.tripDate, direction: route.direction, plannedStart: win.start, plannedEnd: win.end, createdBy: actorId }); }
  catch (err) { if (err.code === 11000) throw AppError.conflict('This route already has a trip on that day.', 'TRIP_EXISTS'); throw err; }
  const passengers = await buildRoster(schoolId, trip, route, hr.transport);
  await recordAudit(ctx, { schoolId, actorId, action: 'trips.create', resourceType: 'trip', resourceId: trip._id, changes: { routeId: String(route._id), tripDate: ymd(body.tripDate), passengers } });
  return { data: { trip: trip.toObject(), passengers, overCapacity: passengers > vehicle.capacity } };
}
export async function refreshRoster(schoolId, grants, actorId, id, ctx) {
  const { trip } = await loadTrip(schoolId, grants, id);
  if (trip.status !== 'scheduled') throw AppError.conflict('The roster is frozen once the trip has left.', 'INVALID_STATE_TRANSITION');
  const route = await TransportRoute.findOne({ _id: trip.routeId, schoolId }).lean(); const hr = await hrContext(schoolId);
  const added = await buildRoster(schoolId, trip, route, hr.transport);
  const leg = route.direction === 'pickup' ? 'pickup' : 'drop';
  const still = new Set((await StudentTransportAssignment.find({ schoolId, status: 'active', [`${leg}RouteId`]: route._id }).select('studentId').lean()).map((a) => String(a.studentId)));
  const stale = (await TripPassenger.find({ schoolId, tripId: trip._id, state: 'expected', addedLate: false }).select('studentId').lean()).filter((p) => !still.has(String(p.studentId)));
  if (stale.length) await TripPassenger.deleteMany({ schoolId, tripId: trip._id, state: 'expected', studentId: { $in: stale.map((p) => p.studentId) } });
  await recordAudit(ctx, { schoolId, actorId, action: 'trips.refresh_roster', resourceType: 'trip', resourceId: id, changes: { considered: added, removed: stale.length } });
  return { data: { passengers: await TripPassenger.countDocuments({ schoolId, tripId: trip._id }), removed: stale.length } };
}
/** A late rider (e.g. a one-off) is added by a supervisor and is flagged as such. */
export async function addPassenger(schoolId, grants, actorId, id, { studentId, stopId }, ctx) {
  const { trip } = await loadTrip(schoolId, grants, id);
  if (!ACTIVE.includes(trip.status)) throw AppError.conflict('Passengers can only be added to scheduled or running trips.', 'INVALID_STATE_TRANSITION');
  const route = await TransportRoute.findOne({ _id: trip.routeId, schoolId }).lean();
  if (!stopId || !route.stops.some((s) => String(s._id) === String(stopId))) throw invalid('stopId', 'Choose a stop on this route');
  const student = await Student.findOne({ _id: studentId, schoolId, status: 'active' }).select('current').lean();
  if (!student) throw invalid('studentId', 'Student does not exist or is not active');
  const hr = await hrContext(schoolId); const grade = student.current?.classId ? (await SchoolClass.findOne({ _id: student.current.classId, schoolId }).select('gradeLevel').lean())?.gradeLevel : undefined;
  try { await TripPassenger.create({ schoolId, tripId: trip._id, studentId, stopId, addedLate: true, handoverRequired: trip.direction === 'drop' && handoverRequired(grade, hr.transport?.handoverRequiredUpToGrade ?? 5) }); }
  catch (err) { if (err.code === 11000) throw AppError.conflict('The student is already on this trip.', 'ALREADY_ON_TRIP'); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'trips.add_passenger', resourceType: 'trip', resourceId: id, changes: { studentId: String(studentId) } });
  return { data: { added: true } };
}

// ---------------------------------------------------------------- reading
export async function listTrips(schoolId, grants, query) {
  const { scope } = await tripVisibility(schoolId, grants);
  if (scope.mode === 'none') return { data: { trips: [] }, meta: emptyPage };
  const extra = scope.mode === 'filter' ? { $and: [scope.filter] } : {};
  if (query.tripDate) extra.tripDate = query.tripDate;
  const { items, meta } = await listScoped(TripAssignment, schoolId, query, { filterFields: ['status', 'routeId', 'reconciliation'], sortFields: ['tripDate', 'plannedStart', 'createdAt'], defaultSort: '-plannedStart', extra });
  return { data: { trips: items }, meta };
}
export async function unresolvedTrips(schoolId, grants) {
  const { scope } = await tripVisibility(schoolId, grants);
  if (scope.mode === 'none') return { data: { trips: [] } };
  const trips = await TripAssignment.find({ schoolId, reconciliation: 'unresolved', ...(scope.mode === 'filter' && scope.filter) }).sort({ unresolvedSince: 1 }).limit(100).lean();
  return { data: { trips: trips.map((t) => ({ id: t._id, routeId: t.routeId, tripDate: t.tripDate, direction: t.direction, completedAt: t.completedAt, unresolvedSince: t.unresolvedSince, escalationLevel: t.escalationLevel })) } };
}
export async function myTrips(schoolId, actorId) {
  const me = await ownStaff(schoolId, actorId);
  if (!me) throw AppError.conflict('Your login is not linked to an active staff record.', 'NO_STAFF_RECORD');
  const hr = await hrContext(schoolId); const since = addDays(schoolToday(hr.tz), -1);
  const trips = await TripAssignment.find({ schoolId, tripDate: { $gte: since }, $or: [{ driverStaffId: me._id }, { conductorStaffId: me._id }] }).sort({ plannedStart: 1 }).limit(50).lean();
  return { data: { trips: trips.map((t) => ({ id: t._id, routeId: t.routeId, tripDate: t.tripDate, direction: t.direction, plannedStart: t.plannedStart, status: t.status, role: String(t.driverStaffId) === String(me._id) ? 'driver' : 'conductor' })) } };
}
/**
 * What a caller may see of a trip. Drivers get the trip, route and COUNTS (no student names). Passenger-level detail needs
 * transport.passengers.read/record and a trip the caller is crew on (or supervises).
 */
export async function getTrip(schoolId, grants, access, id) {
  const { trip } = await loadTrip(schoolId, grants, id);
  const [route, vehicle, crew, passengers] = await Promise.all([TransportRoute.findOne({ _id: trip.routeId, schoolId }).lean(), Vehicle.findOne({ _id: trip.vehicleId, schoolId }).select('registrationNumber capacity').lean(),
    Staff.find({ schoolId, _id: { $in: [trip.driverStaffId, trip.conductorStaffId].filter(Boolean) } }).select('firstName lastName').lean(), TripPassenger.find({ schoolId, tripId: trip._id }).lean()]);
  const crewName = (sid) => { const s = crew.find((c) => String(c._id) === String(sid)); return s ? `${s.firstName} ${s.lastName}` : null; };
  const seeNames = hasPermission(access.grants, 'transport.passengers.read') || hasPermission(access.grants, 'transport.passengers.record');
  const counts = passengers.reduce((a, p) => ({ ...a, [p.state]: (a[p.state] ?? 0) + 1 }), {});
  const stops = route.stops.map((s) => ({ id: s._id, name: s.name, sequence: s.sequence, offsetMinutes: s.offsetMinutes, passengers: passengers.filter((p) => String(p.stopId) === String(s._id)).length }));
  const view = { trip: { ...trip.toObject(), driverName: crewName(trip.driverStaffId), conductorName: crewName(trip.conductorStaffId) }, route: { name: route.name, direction: route.direction, stops }, vehicle, counts, total: passengers.length };
  if (!seeNames) return { data: view };
  const students = await Student.find({ schoolId, _id: { $in: passengers.map((p) => p.studentId) } }).select('firstName lastName current').lean();
  const names = new Map(students.map((s) => [String(s._id), s]));
  const seq = new Map(route.stops.map((s) => [String(s._id), s.sequence]));
  return { data: { ...view, passengers: passengers.map((p) => ({ studentId: p.studentId, name: names.get(String(p.studentId)) ? `${names.get(String(p.studentId)).firstName} ${names.get(String(p.studentId)).lastName}` : null, stopId: p.stopId, state: p.state, handoverRequired: p.handoverRequired, addedLate: p.addedLate, exception: p.exception?.type ?? null }))
    .sort((a, b) => (seq.get(String(a.stopId)) ?? 0) - (seq.get(String(b.stopId)) ?? 0) || (a.name ?? '').localeCompare(b.name ?? '')) } };
}
/** For handover: the people allowed to receive this child, by name only (no phone numbers, no other student data). */
export async function authorizedReceivers(schoolId, grants, id, studentId) {
  const { trip, me } = await loadTrip(schoolId, grants, id);
  if (!crewMember(trip, me)) throw AppError.forbidden('Only the crew of this trip can look up who may receive a child.');
  const p = await TripPassenger.findOne({ schoolId, tripId: trip._id, studentId }).lean();
  if (!p) throw AppError.notFound('Passenger not found on this trip.');
  const now = new Date();
  const [pickups, links] = await Promise.all([PickupAuthorization.find({ schoolId, studentId, active: true, $or: [{ validTo: null }, { validTo: { $gte: now } }] }).select('name relationship').lean(),
    StudentGuardian.find({ schoolId, studentId, active: true, verifiedAt: { $ne: null } }).select('guardianId relationship').lean()]);
  const guardians = await Guardian.find({ schoolId, _id: { $in: links.map((l) => l.guardianId) } }).select('firstName lastName').lean();
  return { data: { authorizedPickups: pickups.map((x) => ({ id: x._id, name: x.name, relationship: x.relationship })), guardians: guardians.map((g) => ({ id: g._id, name: `${g.firstName} ${g.lastName}`.trim(), relationship: links.find((l) => String(l.guardianId) === String(g._id))?.relationship })) } };
}

// ---------------------------------------------------------------- dispatch
async function crewState(schoolId, staffId, onDate, { needLicense = false } = {}) {
  if (!staffId) return null;
  const s = await Staff.findOne({ _id: staffId, schoolId }).select('status').lean();
  const active = Boolean(s) && s.status === 'active';
  const [licence, leave] = await Promise.all([needLicense ? StaffCredential.findOne({ schoolId, staffId, type: 'driving_license', status: 'verified', expiresOn: { $gte: onDate } }).select('_id').lean() : null,
    LeaveRequest.exists({ schoolId, staffId, status: 'approved', halfDay: 'none', startDate: { $lte: onDate }, endDate: { $gte: onDate } })]);
  return { active, licenseValid: Boolean(licence), onLeave: Boolean(leave) };
}
export async function dispatch(schoolId, grants, access, actorId, id, { odometerStart }, ctx) {
  const { trip, me } = await loadTrip(schoolId, grants, id);
  if (!isDriver(trip, me) && !hasPermission(access.grants, 'transport.trips.manage')) throw AppError.forbidden('Only the driver of this trip (or a transport manager) can dispatch it.');
  const hr = await hrContext(schoolId); const today = localDateString(new Date(), hr.tz);
  if (ymd(trip.tripDate) !== today) throw AppError.conflict('A trip can only be dispatched on its own date.', 'WRONG_DAY');
  const [vehicle, inspection, passengerCount] = await Promise.all([Vehicle.findOne({ _id: trip.vehicleId, schoolId }).lean(), VehicleInspection.findOne({ schoolId, tripId: trip._id, type: 'pre_trip' }).sort({ createdAt: -1 }).lean(), TripPassenger.countDocuments({ schoolId, tripId: trip._id })]);
  const blockers = dispatchBlockers({ trip, vehicle, onDate: trip.tripDate, driver: await crewState(schoolId, trip.driverStaffId, trip.tripDate, { needLicense: true }), conductor: await crewState(schoolId, trip.conductorStaffId, trip.tripDate),
    conductorRequired: hr.transport?.conductorRequired ?? true, inspection, sameLocalDay: Boolean(inspection) && ymd(inspection.inspectedOn) === today, passengerCount, odometerStart });
  if (blockers.length) { const e = AppError.conflict('The trip cannot be dispatched.', 'DISPATCH_BLOCKED'); e.details = blockers.map((b) => ({ path: b.code, message: b.message })); await recordAudit(ctx, { schoolId, actorId, action: 'trips.dispatch', resourceType: 'trip', resourceId: id, result: 'denied', changes: { blockers: blockers.map((b) => b.code) } }); throw e; }
  const upd = await TripAssignment.findOneAndUpdate({ _id: id, schoolId, status: 'scheduled' }, { $set: { status: 'dispatched', departedAt: new Date(), odometerStart } }, { new: true });
  if (!upd) throw AppError.conflict('The trip changed concurrently.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: 'trips.dispatch', resourceType: 'trip', resourceId: id, changes: { passengers: passengerCount, inspection: inspection.result, clearedOverride: Boolean(inspection.clearedAt) } });
  return { data: { trip: upd.toObject() } };
}

// ---------------------------------------------------------------- passenger events
const FRIENDLY = { boarded: 'child_boarded', dropped_off: 'child_dropped', not_handed_over: 'child_not_handed_over', missed_pickup: 'child_not_handed_over' };
/**
 * Records one passenger milestone. Only the trip's conductor (or its driver when no conductor is assigned) may record, only while
 * the trip is running, only for rostered passengers and only along the allowed state machine. The same event twice returns the original.
 */
export async function recordEvent(schoolId, grants, actorId, id, body, ctx) {
  const { trip, me } = await loadTrip(schoolId, grants, id);
  const mayRecord = isConductor(trip, me) || (!trip.conductorStaffId && isDriver(trip, me));
  if (!mayRecord) throw AppError.forbidden('Only the conductor of this trip can record passenger events.');
  if (trip.status !== 'dispatched') throw AppError.conflict('Passenger events can only be recorded while the trip is running.', 'TRIP_NOT_RUNNING');
  const passenger = await TripPassenger.findOne({ schoolId, tripId: trip._id, studentId: body.studentId });
  if (!passenger) throw AppError.notFound('This student is not on the trip roster. Ask a supervisor to add them.');
  const milestone = ['boarded', 'pickup_absent', 'dropped_off', 'handover_confirmed'].includes(body.type);
  const prior = body.eventKey ? await PassengerEvent.findOne({ tripId: trip._id, eventKey: body.eventKey }) : milestone ? await PassengerEvent.findOne({ tripId: trip._id, studentId: body.studentId, type: body.type }) : null;
  if (prior) { if (String(prior.studentId) !== String(body.studentId) || prior.type !== body.type) throw AppError.conflict('That event key was used for a different event.', 'EVENT_KEY_REUSED'); return { data: { event: prior.toObject(), passengerState: passenger.state, replayed: true } }; }
  const problems = eventProblems(body.type, { direction: trip.direction, stopId: body.stopId, handover: body.handover, method: body.method, note: body.note });
  if (problems.length) throw AppError.validation(problems.map((message) => ({ location: 'body', path: body.type, message })));
  if (body.stopId && String(body.stopId) !== String(passenger.stopId)) throw invalid('stopId', 'That is not this child\'s assigned stop. A supervisor must change the stop first.');
  const next = nextPassengerState(passenger.state, body.type, { direction: trip.direction, handoverRequired: passenger.handoverRequired });
  if (!next) throw AppError.conflict(`${body.type.replace(/_/g, ' ')} cannot be recorded for a passenger who is ${passenger.state.replace(/_/g, ' ')}.`, 'INVALID_PASSENGER_STATE');
  if (body.type === 'handover_confirmed') await verifyReceiver(schoolId, body.studentId, body.handover);
  const claimed = await TripPassenger.findOneAndUpdate({ _id: passenger._id, state: passenger.state }, { $set: { state: next.state, ...(next.exception && { exception: { type: next.exception, raisedAt: new Date() } }) } }, { new: true });
  if (!claimed) throw AppError.conflict('The passenger\'s status changed at the same moment. Reload and retry.', 'VERSION_CONFLICT');
  let ev;
  try { ev = await PassengerEvent.create({ schoolId, tripId: trip._id, studentId: body.studentId, type: body.type, stopId: body.stopId ?? null, at: new Date(), recordedByStaffId: me?._id ?? null, recordedByUserId: actorId, method: body.method, handover: body.handover, note: body.note, eventKey: body.eventKey }); }
  catch (err) { await TripPassenger.updateOne({ _id: passenger._id }, { $set: { state: passenger.state }, $unset: { exception: 1 } }); throw err.code === 11000 ? AppError.conflict('That event was recorded at the same moment.', 'VERSION_CONFLICT') : err; }
  await recordAudit(ctx, { schoolId, actorId, action: `passenger.${body.type}`, resourceType: 'trip', resourceId: id, changes: { studentId: String(body.studentId), state: next.state, method: body.method } });
  if (FRIENDLY[body.type]) await notifyStudentsAudience({ schoolId, studentIds: [body.studentId], templateKey: FRIENDLY[body.type], dedupeKey: `trip:${trip._id}:${body.studentId}:${body.type}`, data: { tripId: String(trip._id) }, students: false });
  if (next.exception) { // immediate escalation: a child is not accounted for
    await systemIncident({ schoolId, trip, actorId, type: 'safety', severity: 'emergency', description: body.type === 'missed_pickup' ? 'A child was missed at pickup.' : 'A child was not handed over.', studentIds: [body.studentId] });
    await raiseTransportAlert({ schoolId, trip, dedupeKey: `trip:${trip._id}:${body.studentId}:exception` });
  }
  return { data: { event: ev.toObject(), passengerState: claimed.state, replayed: false } };
}
async function verifyReceiver(schoolId, studentId, h) {
  if (h.toType === 'authorized_pickup') {
    const ok = await PickupAuthorization.exists({ _id: h.pickupAuthorizationId, schoolId, studentId, active: true, $or: [{ validTo: null }, { validTo: { $gte: new Date() } }] });
    if (!ok) throw invalid('handover.pickupAuthorizationId', 'That person is not an authorised pickup for this student');
  } else if (h.guardianId) {
    const ok = await StudentGuardian.exists({ schoolId, studentId, guardianId: h.guardianId, active: true, verifiedAt: { $ne: null } });
    if (!ok) throw invalid('handover.guardianId', 'That person is not a verified guardian of this student');
  }
}

// ---------------------------------------------------------------- sweep, completion, resolution, review
export async function recordSweep(schoolId, grants, actorId, id, body, ctx) {
  const { trip, me } = await loadTrip(schoolId, grants, id);
  if (!crewMember(trip, me)) throw AppError.forbidden('Only the crew of this trip can record the bus sweep.');
  if (trip.status !== 'dispatched') throw AppError.conflict('The sweep is recorded while the trip is running, before completing it.', 'TRIP_NOT_RUNNING');
  const items = body.items.map((i) => ({ code: i.code, label: i.label ?? i.code, ok: i.ok })); const allClear = items.every((i) => i.ok);
  const missing = SWEEP_CHECKLIST.filter((c) => !items.some((i) => i.code === c.code)).map((c) => c.code);
  if (missing.length) throw invalid('items', `Sweep checks are missing: ${missing.join(', ')}`);
  const sweep = await BusSweep.create({ schoolId, tripId: trip._id, byStaffId: me._id, byUserId: actorId, at: new Date(), items, allClear, notes: body.notes });
  await recordAudit(ctx, { schoolId, actorId, action: 'trips.sweep', resourceType: 'trip', resourceId: id, changes: { allClear } });
  if (!allClear) { await systemIncident({ schoolId, trip, actorId, type: 'safety', severity: 'emergency', description: 'The bus sweep did not come back clear.' }); await raiseTransportAlert({ schoolId, trip, dedupeKey: `trip:${trip._id}:sweep:${sweep._id}` }); }
  return { data: { sweep: sweep.toObject() } };
}
/** Recomputes whether every child is accounted for. A trip finishing does NOT make anyone safe: unrecorded passengers stay unresolved. */
async function recomputeReconciliation(schoolId, trip) {
  const passengers = await TripPassenger.find({ schoolId, tripId: trip._id }).lean();
  const r = reconcileTrip(passengers, { completed: trip.status === 'completed' });
  if (trip.status !== 'completed') return r;
  const set = r.resolved ? { reconciliation: 'resolved' } : { reconciliation: 'unresolved', ...(trip.reconciliation !== 'unresolved' && { unresolvedSince: new Date() }) };
  await TripAssignment.updateOne({ _id: trip._id }, { $set: set, ...(r.resolved && { $unset: { unresolvedSince: 1 } }) });
  return r;
}
export async function completeTrip(schoolId, grants, access, actorId, id, { odometerEnd, fuelLitres }, ctx) {
  const { trip, me } = await loadTrip(schoolId, grants, id);
  if (!isDriver(trip, me) && !hasPermission(access.grants, 'transport.trips.manage')) throw AppError.forbidden('Only the driver of this trip (or a transport manager) can complete it.');
  if (trip.status !== 'dispatched') throw AppError.conflict('Only a running trip can be completed.', 'INVALID_STATE_TRANSITION');
  if (odometerEnd < trip.odometerStart) throw invalid('odometerEnd', 'The final odometer reading cannot be lower than the starting reading');
  const sweep = await BusSweep.findOne({ schoolId, tripId: trip._id, at: { $gte: trip.departedAt } }).sort({ at: -1 }).lean();
  if (!sweep) throw AppError.conflict('Record the bus sweep before completing the trip.', 'SWEEP_REQUIRED');
  if (!sweep.allClear) throw AppError.conflict('The last bus sweep was not clear. Resolve the problem and record a clear sweep.', 'SWEEP_NOT_CLEAR');
  const upd = await TripAssignment.findOneAndUpdate({ _id: id, schoolId, status: 'dispatched' }, { $set: { status: 'completed', completedAt: new Date(), odometerEnd, fuelLitres } }, { new: true });
  if (!upd) throw AppError.conflict('The trip changed concurrently.', 'VERSION_CONFLICT');
  await Vehicle.updateOne({ _id: trip.vehicleId, schoolId, odometerKm: { $lt: odometerEnd } }, { $set: { odometerKm: odometerEnd } });
  const r = await recomputeReconciliation(schoolId, upd);
  await recordAudit(ctx, { schoolId, actorId, action: 'trips.complete', resourceType: 'trip', resourceId: id, changes: { unresolved: r.unresolved.length, distanceKm: odometerEnd - trip.odometerStart } });
  if (!r.resolved) await raiseTransportAlert({ schoolId, trip: upd, dedupeKey: `trip:${id}:unresolved:0` });
  return { data: { trip: (await TripAssignment.findById(id).lean()), reconciled: r.resolved, unresolved: r.unresolved } };
}
/** Supervisor resolution of a passenger who is not accounted for. It records who, how and why; nothing is resolved implicitly. */
export async function resolvePassenger(schoolId, grants, actorId, id, studentId, body, ctx) {
  const { trip } = await loadTrip(schoolId, grants, id);
  if (!['dispatched', 'completed'].includes(trip.status)) throw AppError.conflict('Only running or completed trips have passengers to resolve.', 'INVALID_STATE_TRANSITION');
  const passenger = await TripPassenger.findOne({ schoolId, tripId: trip._id, studentId });
  if (!passenger) throw AppError.notFound('Passenger not found on this trip.');
  const next = nextPassengerState(passenger.state, 'exception_resolved');
  if (!next) throw AppError.conflict(`A passenger who is ${passenger.state.replace(/_/g, ' ')} needs no resolution.`, 'INVALID_PASSENGER_STATE');
  const claimed = await TripPassenger.findOneAndUpdate({ _id: passenger._id, state: passenger.state }, { $set: { state: 'resolved', 'exception.resolvedAt': new Date(), 'exception.resolvedBy': actorId, 'exception.resolution': body.resolution, 'exception.note': body.note, ...(!passenger.exception?.type && { 'exception.type': passenger.state }) } }, { new: true });
  if (!claimed) throw AppError.conflict('The passenger\'s status changed at the same moment.', 'VERSION_CONFLICT');
  await PassengerEvent.create({ schoolId, tripId: trip._id, studentId, type: 'exception_resolved', at: new Date(), recordedByUserId: actorId, method: 'supervisor', note: `${body.resolution}: ${body.note}`, handover: body.personName ? { toType: 'guardian', personName: body.personName } : undefined });
  const fresh = await TripAssignment.findById(trip._id).lean(); const r = await recomputeReconciliation(schoolId, fresh);
  await recordAudit(ctx, { schoolId, actorId, action: 'passenger.resolve', resourceType: 'trip', resourceId: id, reason: body.note, changes: { studentId: String(studentId), resolution: body.resolution, tripReconciled: r.resolved } });
  return { data: { passengerState: 'resolved', tripReconciled: r.resolved, unresolved: r.unresolved } };
}
export async function reviewTrip(schoolId, grants, actorId, id, body, ctx) {
  const { trip } = await loadTrip(schoolId, grants, id);
  if (trip.status !== 'completed') throw AppError.conflict('Only completed trips can be reviewed.', 'INVALID_STATE_TRANSITION');
  if (trip.reconciliation !== 'resolved') throw AppError.conflict('Every passenger must be accounted for before a trip can be approved.', 'UNRESOLVED_PASSENGERS');
  const upd = await TripAssignment.findOneAndUpdate({ _id: id, schoolId, status: 'completed', reconciliation: 'resolved', 'review.outcome': { $exists: false } }, { $set: { review: { outcome: body.outcome, notes: body.notes, by: actorId, at: new Date() } } }, { new: true });
  if (!upd) throw AppError.conflict('The trip was already reviewed or changed.', 'ALREADY_REVIEWED');
  await recordAudit(ctx, { schoolId, actorId, action: `trips.review_${body.outcome}`, resourceType: 'trip', resourceId: id, reason: body.notes });
  return { data: { trip: upd.toObject() } };
}
export async function substituteConductor(schoolId, grants, actorId, id, { staffId, reason }, ctx) {
  const { trip } = await loadTrip(schoolId, grants, id);
  if (!ACTIVE.includes(trip.status)) throw AppError.conflict('The conductor can only be changed on scheduled or running trips.', 'INVALID_STATE_TRANSITION');
  if (String(staffId) === String(trip.driverStaffId) || String(staffId) === String(trip.conductorStaffId)) throw invalid('staffId', 'Choose a different person');
  await assertCrew(schoolId, staffId, 'staffId', 'The substitute');
  if (await LeaveRequest.exists({ schoolId, staffId, status: 'approved', halfDay: 'none', startDate: { $lte: trip.tripDate }, endDate: { $gte: trip.tripDate } })) throw AppError.conflict('The substitute is on approved leave.', 'ON_LEAVE');
  if (await TripAssignment.exists({ schoolId, _id: { $ne: trip._id }, status: { $in: ACTIVE }, plannedStart: { $lt: trip.plannedEnd }, plannedEnd: { $gt: trip.plannedStart }, $or: [{ conductorStaffId: staffId }, { driverStaffId: staffId }] })) throw AppError.conflict('The substitute is already on an overlapping trip.', 'TRIP_CONFLICT');
  const upd = await TripAssignment.findOneAndUpdate({ _id: id, schoolId, status: { $in: ACTIVE }, conductorStaffId: trip.conductorStaffId }, { $set: { conductorStaffId: staffId }, $push: { conductorHistory: { fromStaffId: trip.conductorStaffId, toStaffId: staffId, reason, by: actorId, at: new Date() } } }, { new: true });
  if (!upd) throw AppError.conflict('The trip changed concurrently.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: 'trips.substitute_conductor', resourceType: 'trip', resourceId: id, reason, changes: { from: String(trip.conductorStaffId ?? ''), to: String(staffId) } });
  return { data: { trip: upd.toObject() } };
}
export async function cancelTrip(schoolId, grants, actorId, id, { reason }, ctx) {
  const { trip } = await loadTrip(schoolId, grants, id);
  if (trip.status !== 'scheduled') throw AppError.conflict('Only a scheduled trip can be cancelled. A running trip must be completed.', 'INVALID_STATE_TRANSITION');
  const upd = await TripAssignment.findOneAndUpdate({ _id: id, schoolId, status: 'scheduled' }, { $set: { status: 'cancelled', cancelReason: reason } }, { new: true });
  if (!upd) throw AppError.conflict('The trip changed concurrently.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: 'trips.cancel', resourceType: 'trip', resourceId: id, reason });
  return { data: { trip: upd.toObject() } };
}
/**
 * Job: completed trips with unaccounted-for passengers escalate up a ladder (level 1 after N minutes: supervisors; level 2 after 3N:
 * leadership too). Each level fires once (atomic on escalationLevel) and the passengers stay visible until someone resolves them.
 */
export async function escalateUnresolvedTrips(now = new Date()) {
  let escalated = 0;
  for (const school of await School.find({ status: 'active' }).select('_id').lean()) {
    const schoolId = school._id; const hr = await hrContext(schoolId); const minutes = hr.transport?.unresolvedEscalationMinutes ?? 10;
    const trips = await TripAssignment.find({ schoolId, status: 'completed', reconciliation: 'unresolved', unresolvedSince: { $lte: new Date(now.getTime() - minutes * 60000) } }).limit(200).lean();
    for (const t of trips) {
      const level = escalationLevelFor(t.unresolvedSince, now, minutes);
      if (level <= (t.escalationLevel ?? 0)) continue;
      const claimed = await TripAssignment.findOneAndUpdate({ _id: t._id, reconciliation: 'unresolved', escalationLevel: t.escalationLevel ?? 0 }, { $set: { escalationLevel: level, escalatedAt: now } }, { new: true });
      if (!claimed) continue;
      await raiseTransportAlert({ schoolId, trip: claimed, dedupeKey: `trip:${t._id}:unresolved:${level}`, leadership: level >= 2 });
      await recordAudit({ requestId: null }, { schoolId, action: 'trips.escalate_unresolved', resourceType: 'trip', resourceId: t._id, changes: { level } });
      escalated += 1;
    }
  }
  return { escalated };
}
export { toUtcMidnight };
