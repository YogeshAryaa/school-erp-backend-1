import mongoose from 'mongoose';
import { schoolToday } from '../../shared/utils/dates.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { Vehicle, VehicleMaintenance, TripAssignment, TransportIncident, VehicleInspection, TripPassenger } from './model.js';
import { vehicleCompliance } from './rules.js';

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const inc = (o, k) => { o[k] = (o[k] ?? 0) + 1; return o; };
/** Route, vehicle and safety overview for a date range. */
export async function summary(schoolId, { from, to }) {
  const tz = await getSchoolTimezone(schoolId); const today = schoolToday(tz); const sid = oid(schoolId);
  const [trips, incidents, failed, vehicles, overdue, unresolved, perRoute] = await Promise.all([
    TripAssignment.aggregate([{ $match: { schoolId: sid, tripDate: { $gte: from, $lte: to } } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    TransportIncident.aggregate([{ $match: { schoolId: sid, createdAt: { $gte: from, $lte: new Date(to.getTime() + 86399999) } } }, { $group: { _id: { severity: '$severity', status: '$status' }, n: { $sum: 1 } } }]),
    VehicleInspection.countDocuments({ schoolId, result: 'fail_critical', clearedAt: { $exists: false } }),
    Vehicle.find({ schoolId, status: { $ne: 'retired' } }).lean(),
    VehicleMaintenance.countDocuments({ schoolId, status: 'scheduled', dueDate: { $lt: today } }),
    TripAssignment.countDocuments({ schoolId, reconciliation: 'unresolved' }),
    TripAssignment.aggregate([{ $match: { schoolId: sid, tripDate: { $gte: from, $lte: to }, status: 'completed' } }, { $group: { _id: '$routeId', trips: { $sum: 1 }, km: { $sum: { $subtract: [{ $ifNull: ['$odometerEnd', 0] }, { $ifNull: ['$odometerStart', 0] }] } } } }]),
  ]);
  const byStatus = trips.reduce((a, t) => ({ ...a, [t._id]: t.n }), {});
  const incidentCounts = incidents.reduce((a, i) => { inc(a.bySeverity, i._id.severity); a.open += i._id.status === 'open' ? i.n : 0; a.total += i.n; return a; }, { total: 0, open: 0, bySeverity: {} });
  const passengers = await TripPassenger.aggregate([{ $match: { schoolId: sid, state: { $in: ['boarded', 'dropped_pending_handover', 'exception'] } } }, { $group: { _id: '$state', n: { $sum: 1 } } }]);
  return { data: { from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), trips: { byStatus, total: Object.values(byStatus).reduce((a, b) => a + b, 0) }, incidents: incidentCounts,
    safety: { uncleared_critical_inspections: failed, trips_with_unresolved_passengers: unresolved, passengers_not_accounted_for: Object.fromEntries(passengers.map((p) => [p._id, p.n])), overdue_maintenance: overdue },
    vehicles: { total: vehicles.length, paperwork_problems: vehicles.filter((v) => !vehicleCompliance(v, today).valid).length },
    routes: perRoute.map((r) => ({ routeId: r._id, completedTrips: r.trips, distanceKm: r.km })) } };
}
