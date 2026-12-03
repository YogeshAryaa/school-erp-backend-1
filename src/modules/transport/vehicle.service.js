import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, changedFields } from '../../shared/database/scoped.js';
import { schoolToday } from '../../shared/utils/dates.js';
import { recordAudit } from '../audit/service.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { Vehicle, VehicleMaintenance, TripAssignment, TripPassenger } from './model.js';
import { vehicleCompliance } from './rules.js';

const FIELDS = ['type', 'capacity', 'make', 'model', 'registrationExpiry', 'insuranceExpiry', 'fitnessExpiry', 'permitExpiry', 'status'];

export const listVehicles = async (schoolId, q) => { const { items, meta } = await listScoped(Vehicle, schoolId, q, { filterFields: ['status'], searchFields: ['registrationNumber', 'make', 'model'], sortFields: ['registrationNumber', 'createdAt'], defaultSort: 'registrationNumber' }); return { data: { vehicles: items }, meta }; };
export async function createVehicle(schoolId, actorId, body, ctx) {
  const v = await Vehicle.create({ ...body, schoolId, createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'vehicles.create', resourceType: 'vehicle', resourceId: v._id, changes: { registrationNumber: v.registrationNumber } });
  return { data: { vehicle: v.toObject() } };
}
export async function getVehicle(schoolId, id) {
  const v = await getOr404(Vehicle, schoolId, id, 'Vehicle'); const tz = await getSchoolTimezone(schoolId);
  return { data: { vehicle: v.toObject(), compliance: vehicleCompliance(v, schoolToday(tz)), maintenance: await VehicleMaintenance.find({ schoolId, vehicleId: v._id }).sort({ createdAt: -1 }).limit(20).lean() } };
}
/** A vehicle with upcoming trips cannot be retired or taken out of service silently. */
export async function updateVehicle(schoolId, actorId, id, body, ctx) {
  const v = await getOr404(Vehicle, schoolId, id, 'Vehicle');
  if (body.status && body.status !== 'active' && await TripAssignment.exists({ schoolId, vehicleId: v._id, status: { $in: ['scheduled', 'dispatched'] } })) throw AppError.conflict('This vehicle has scheduled or running trips. Reassign or cancel them first.', 'HAS_ACTIVE_CHILDREN');
  if (body.capacity && body.capacity < v.capacity) {
    const busy = await TripAssignment.find({ schoolId, vehicleId: v._id, status: 'scheduled' }).select('_id').lean();
    for (const t of busy) if (await TripPassenger.countDocuments({ tripId: t._id }) > body.capacity) throw AppError.conflict('A scheduled trip already has more passengers than the new capacity.', 'OVER_CAPACITY');
  }
  const before = v.toObject(); v.set(body); await v.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'vehicles.update', resourceType: 'vehicle', resourceId: id, changes: changedFields(before, v.toObject(), FIELDS) });
  return { data: { vehicle: v.toObject() } };
}
/** Vehicles whose paperwork is expired, missing or expiring within N days. */
export async function complianceReport(schoolId, { days = '30' }) {
  const tz = await getSchoolTimezone(schoolId); const today = schoolToday(tz);
  const vehicles = await Vehicle.find({ schoolId, status: { $ne: 'retired' } }).lean();
  const rows = vehicles.map((v) => ({ vehicleId: v._id, registrationNumber: v.registrationNumber, status: v.status, ...vehicleCompliance(v, today, Number(days)) })).filter((r) => !r.valid || r.expiringSoon.length);
  return { data: { asOf: today.toISOString().slice(0, 10), withinDays: Number(days), vehicles: rows } };
}
export const listMaintenance = async (schoolId, id) => ({ data: { maintenance: await VehicleMaintenance.find({ schoolId, vehicleId: (await getOr404(Vehicle, schoolId, id, 'Vehicle'))._id }).sort({ dueDate: 1 }).lean() } });
export async function scheduleMaintenance(schoolId, actorId, id, body, ctx) {
  const v = await getOr404(Vehicle, schoolId, id, 'Vehicle');
  const m = await VehicleMaintenance.create({ ...body, schoolId, vehicleId: v._id, createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'vehicles.maintenance_schedule', resourceType: 'vehicle', resourceId: id, changes: { type: m.type } });
  return { data: { maintenance: m.toObject() } };
}
export async function completeMaintenance(schoolId, actorId, id, maintenanceId, body, ctx) {
  const m = await VehicleMaintenance.findOneAndUpdate({ _id: maintenanceId, schoolId, vehicleId: id, status: 'scheduled' }, { $set: { status: 'done', completedAt: new Date(), completedBy: actorId, odometerKm: body.odometerKm, notes: body.notes } }, { new: true });
  if (!m) throw AppError.notFound('Scheduled maintenance not found.');
  if (body.odometerKm) await Vehicle.updateOne({ _id: id, schoolId, odometerKm: { $lt: body.odometerKm } }, { $set: { odometerKm: body.odometerKm } });
  await recordAudit(ctx, { schoolId, actorId, action: 'vehicles.maintenance_complete', resourceType: 'vehicle', resourceId: id });
  return { data: { maintenance: m.toObject() } };
}
