import { logger } from '../../config/logger.js';
import { Staff } from '../staff/model.js';
import { Role } from '../roles/model.js';
import { RoleAssignment } from '../roles/assignment.model.js';
import { notifyUsers, dbReady } from '../notifications/service.js';
import { TransportIncident } from './model.js';

/** Logins holding any of the given role keys (active, not revoked, within their effective dates). */
export async function usersWithRoles(schoolId, keys) {
  const roles = await Role.find({ schoolId, key: { $in: keys }, status: 'active' }).select('_id').lean();
  if (!roles.length) return [];
  const now = new Date();
  const rows = await RoleAssignment.find({ schoolId, roleId: { $in: roles.map((r) => r._id) }, revokedAt: null, effectiveFrom: { $lte: now }, $or: [{ effectiveTo: null }, { effectiveTo: { $gt: now } }] }).select('userId').lean();
  return [...new Set(rows.map((r) => String(r.userId)))];
}
/** The designated recipients: the crew's supervisors and the transport supervisor role; leadership too once escalated. */
export async function transportAlertRecipients(schoolId, trip, { leadership = false } = {}) {
  const crew = await Staff.find({ schoolId, _id: { $in: [trip.driverStaffId, trip.conductorStaffId].filter(Boolean) } }).select('supervisorId').lean();
  const sup = await Staff.find({ schoolId, _id: { $in: crew.map((c) => c.supervisorId).filter(Boolean) } }).select('userId').lean();
  const ids = new Set(sup.map((s) => s.userId).filter(Boolean).map(String));
  for (const u of await usersWithRoles(schoolId, ['TRANSPORT_SUPERVISOR', ...(leadership ? ['PRINCIPAL', 'SCHOOL_ADMIN'] : [])])) ids.add(u);
  return [...ids];
}
/** Generic, best-effort alert. It never throws and never contains child or location details. */
export async function raiseTransportAlert({ schoolId, trip, dedupeKey, leadership = false }) {
  if (!dbReady()) return { skipped: true };
  try { return await notifyUsers({ schoolId, userIds: await transportAlertRecipients(schoolId, trip, { leadership }), templateKey: 'transport_alert', dedupeKey, data: { tripId: String(trip._id) } }); }
  catch (err) { logger.error({ err, dedupeKey }, 'transport alert failed'); return { error: err.message }; }
}
/** Records a system-raised incident so the problem is visible in the incident list, not only in a notification. */
export function systemIncident({ schoolId, trip, actorId, type, severity, description, studentIds = [] }) {
  return TransportIncident.create({ schoolId, tripId: trip._id, vehicleId: trip.vehicleId, type, severity, description, studentIds, reportedBy: actorId, system: true });
}
