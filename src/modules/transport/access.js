import { AppError } from '../../shared/errors/AppError.js';
import { Staff } from '../staff/model.js';
import { TripAssignment } from './model.js';
import { buildTripFilter } from './rules.js';

export async function ownStaff(schoolId, userId) {
  return Staff.findOne({ schoolId, userId, status: { $in: ['active', 'resigned'] } }).select('_id departmentId jobRoleId').lean();
}
/** Visibility: school-wide, or trips where the caller (or one of their direct reports) is driver or conductor. */
export async function tripVisibility(schoolId, grants) {
  const actor = grants[0]?.actorId;
  const me = await ownStaff(schoolId, actor);
  const needsReports = grants.some((g) => g.scope?.type === 'assigned_records');
  const reportIds = needsReports && me ? await Staff.distinct('_id', { schoolId, supervisorId: me._id }) : [];
  return { me, scope: buildTripFilter(grants, { meId: me?._id ?? null, reportIds }) };
}
/** Out-of-scope and missing are both 404: a conductor cannot even confirm that an unrelated trip exists. */
export async function loadTrip(schoolId, grants, id) {
  const { me, scope } = await tripVisibility(schoolId, grants);
  if (scope.mode === 'none') throw AppError.notFound('Trip not found.');
  const trip = await TripAssignment.findOne({ _id: id, schoolId, ...(scope.mode === 'filter' && scope.filter) });
  if (!trip) throw AppError.notFound('Trip not found.');
  return { trip, me, scope };
}
export const isDriver = (trip, me) => Boolean(me) && String(trip.driverStaffId) === String(me._id);
export const isConductor = (trip, me) => Boolean(me) && Boolean(trip.conductorStaffId) && String(trip.conductorStaffId) === String(me._id);
export const crewMember = (trip, me) => isDriver(trip, me) || isConductor(trip, me);
