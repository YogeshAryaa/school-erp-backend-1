export const VISITOR_TRANSITIONS = { expected: ['checkedIn', 'denied'], checkedIn: ['checkedOut', 'overdue'], overdue: ['checkedOut'], checkedOut: [], denied: [] };
export const canMoveVisitor = (from, to) => VISITOR_TRANSITIONS[from]?.includes(to) ?? false;
export const INCIDENT_TRANSITIONS = { reported: ['assigned', 'escalated'], assigned: ['underInvestigation', 'escalated', 'resolved'], underInvestigation: ['escalated', 'resolved'], escalated: ['assigned', 'underInvestigation', 'resolved'], resolved: ['closed'], closed: [] };
export const canMoveIncident = (from, to) => INCIDENT_TRANSITIONS[from]?.includes(to) ?? false;
/** A visitor who has been inside longer than the school's limit is overdue (still inside, needs a check). */
export const isVisitorOverdue = (v, now, maxHours) => v.status === 'checkedIn' && v.checkInAt && now - v.checkInAt >= maxHours * 3600000;
export const normaliseVehicleNumber = (n) => String(n).toUpperCase().replace(/[^A-Z0-9]/g, '');
export const VEHICLE_LOG_RETENTION_DAYS = 90;
/** People involved in an incident cannot also be its reviewer (conflict of interest), nor the person who reported it. */
export function reviewerConflict({ involvedPeople, reporterUserId, reviewerStaffId, reviewerUserId }) {
  if (reviewerUserId && String(reviewerUserId) === String(reporterUserId)) return 'The reviewer cannot be the person who reported the incident.';
  if (involvedPeople.some((p) => p.kind === 'staff' && p.refId && String(p.refId) === String(reviewerStaffId))) return 'A person involved in the incident cannot review it.';
  return null;
}
/** What a caller sees of an incident: restricted text and people only for authorised readers and the reporter. */
export function shapeIncident(i, { restricted, userId }) {
  const full = restricted || String(i.reportedBy) === String(userId);
  const { restrictedDescription, involvedPeople, evidenceDocumentIds, history, ...rest } = i;
  return full ? i : rest;
}
/** Minimum student data for the gate: enough to identify the child, nothing about fees, health or family. */
export const gateStudentView = (s, cls, sec) => ({ id: s._id, name: `${s.firstName} ${s.lastName}`.trim(), admissionNumber: s.admissionNumber, className: cls ?? null, sectionName: sec ?? null });
