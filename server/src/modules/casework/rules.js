export const CERT_TRANSITIONS = { requested: ['approved', 'rejected', 'cancelled'], approved: ['issued', 'cancelled'], issued: ['revoked'], rejected: [], cancelled: [], revoked: [] };
export const canMoveCert = (a, b) => CERT_TRANSITIONS[a]?.includes(b) ?? false;
/** A transfer certificate is only for a student who has left (or is leaving) and owes nothing. */
export function certificateBlockers(type, { studentStatus, dues }) {
  const b = [];
  if (type === 'transfer') { if (!['withdrawn', 'transferred', 'graduated'].includes(studentStatus)) b.push('The student must be recorded as withdrawn, transferred or graduated first.'); if (dues > 0) b.push('There are unpaid fee dues.'); }
  else if (studentStatus === 'archived') b.push('This student record is archived.');
  return b;
}
export const verificationCode = (rand) => rand.slice(0, 10).toUpperCase();
export const ENQUIRY_TRANSITIONS = { new: ['contacted', 'lost'], contacted: ['visit_scheduled', 'application_started', 'lost'], visit_scheduled: ['visited', 'contacted', 'lost'], visited: ['application_started', 'lost'], application_started: ['converted', 'lost'], converted: [], lost: [] };
export const canMoveEnquiry = (a, b) => ENQUIRY_TRANSITIONS[a]?.includes(b) ?? false;
export const normPhone = (p) => String(p).replace(/\D/g, '').slice(-10);
export const COMPLAINT_TRANSITIONS = { received: ['triaged', 'escalated'], triaged: ['investigating', 'escalated'], investigating: ['escalated', 'resolved'], escalated: ['investigating', 'resolved'], resolved: ['closed'], closed: [] };
export const canMoveComplaint = (a, b) => COMPLAINT_TRANSITIONS[a]?.includes(b) ?? false;
/**
 * Conflict of interest for an investigator. subjects: [{ staffId, userId, supervisorId }], investigator: { staffId, userId, supervisorId }.
 * Blocks: the reporter, anyone complained about, the direct supervisor of a subject, and a subject who supervises the investigator.
 */
export function investigatorConflict({ subjects, investigator, reporterUserId }) {
  if (reporterUserId && investigator.userId && String(reporterUserId) === String(investigator.userId)) return 'The investigator cannot be the person who raised the complaint.';
  for (const s of subjects) {
    if (String(s.staffId) === String(investigator.staffId)) return 'A person who is the subject of the complaint cannot investigate it.';
    if (s.supervisorId && String(s.supervisorId) === String(investigator.staffId)) return 'The investigator directly supervises someone named in the complaint.';
    if (investigator.supervisorId && String(investigator.supervisorId) === String(s.staffId)) return 'Someone named in the complaint directly supervises the investigator.';
  }
  return null;
}
/**
 * Who sees the restricted narrative: the assigned investigator, people explicitly granted this case (e.g. on escalation), and holders of the
 * restricted-read right. Anyone named as a subject never does, whatever role they hold.
 */
export function canReadRestricted({ complaint, actorId, actorStaffId, hasRestrictedRight }) {
  if (actorStaffId && complaint.subjectStaffIds.some((s) => String(s) === String(actorStaffId))) return false;
  if (complaint.assignedInvestigatorUserId && String(complaint.assignedInvestigatorUserId) === String(actorId)) return true;
  if (complaint.accessGrantedTo.some((u) => String(u) === String(actorId))) return true;
  return Boolean(hasRestrictedRight);
}
export const SAFE_FIELDS = '-restrictedDescription -restrictedResolution -subjectStaffIds -evidenceDocumentIds -accessGrantedTo -reportedBy -assignedInvestigatorStaffId';
export function shapeComplaint(c, { restricted, isReporter }) {
  const o = c.toObject ? c.toObject() : { ...c };
  if (!restricted) { for (const f of ['restrictedDescription', 'restrictedResolution', 'subjectStaffIds', 'evidenceDocumentIds', 'accessGrantedTo', 'assignedInvestigatorStaffId', 'history']) delete o[f]; }
  if (!isReporter && (o.anonymous || !restricted)) delete o.reportedBy; // an anonymous reporter is known to nobody but themselves
  if (!isReporter && !restricted) delete o.assignedInvestigatorUserId;
  return o;
}
