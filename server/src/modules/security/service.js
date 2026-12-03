import { AppError } from '../../shared/errors/AppError.js';
import { listScoped } from '../../shared/database/scoped.js';
import { nextSequence, pad } from '../../shared/database/counter.js';
import { localDateString, toUtcMidnight, addDays } from '../../shared/utils/dates.js';
import { recordAudit } from '../audit/service.js';
import { hasPermission } from '../permissions/service.js';
import { School } from '../schools/model.js';
import { Staff } from '../staff/model.js';
import { Student } from '../students/model.js';
import { SchoolClass } from '../classes/model.js';
import { Section } from '../sections/model.js';
import { Guardian, StudentGuardian } from '../guardians/model.js';
import { PickupAuthorization } from '../students/pickup.model.js';
import { Document } from '../documents/model.js';
import { storeDocument, issueDownloadLink } from '../documents/service.js';
import { notifyUsers, notifyStudentsAudience, dbReady } from '../notifications/service.js';
import { hrContext } from '../hr/context.js';
import { usersWithRoles } from '../transport/alerts.js';
import { VisitorLog, VehicleEntryLog, SecurityIncident, PickupRelease } from './model.js';
import { canMoveIncident, canMoveVisitor, gateStudentView, isVisitorOverdue, normaliseVehicleNumber, reviewerConflict, shapeIncident, VEHICLE_LOG_RETENTION_DAYS } from './rules.js';

const emptyPage = { page: 1, limit: 0, total: 0, totalPages: 0 };
const invalid = (path, message) => AppError.validation([{ location: 'body', path, message }]);
const dupKey = (err) => err.code === 11000;
async function alertSecurity(schoolId, key, { leadership = false } = {}) {
  if (!dbReady()) return;
  try { await notifyUsers({ schoolId, userIds: await usersWithRoles(schoolId, ['SECURITY_SUPERVISOR', ...(leadership ? ['PRINCIPAL', 'SCHOOL_ADMIN'] : [])]), templateKey: 'security_alert', dedupeKey: key }); } catch { /* best effort */ }
}

// ---------------------------------------------------------------- visitors
async function passNumber(schoolId, tz, now) { const d = localDateString(now, tz).replaceAll('-', ''); return `V-${d}-${pad(await nextSequence(schoolId, `visitor:${d}`), 3)}`; }
/** Guards see today's and yesterday's log; the full history needs security.visitors.history. */
export async function listVisitors(schoolId, access, q) {
  const hr = await hrContext(schoolId); const today = toUtcMidnight(localDateString(new Date(), hr.tz));
  const full = hasPermission(access.grants, 'security.visitors.history');
  const from = full ? q.from : addDays(today, -1) > (q.from ?? new Date(0)) ? addDays(today, -1) : q.from;
  const extra = { ...((from || q.to) && { expectedOn: { ...(from && { $gte: from }), ...(q.to && { $lte: q.to }) } }) };
  const { items, meta } = await listScoped(VisitorLog, schoolId, q, { filterFields: ['status'], searchFields: ['visitorName', 'passNumber'], sortFields: ['expectedOn', 'checkInAt', 'createdAt'], defaultSort: '-createdAt', extra });
  return { data: { visitors: items }, meta };
}
export async function registerVisitor(schoolId, access, actorId, body, ctx) {
  const host = await Staff.findOne({ _id: body.hostStaffId, schoolId, status: 'active' }).select('userId').lean();
  if (!host) throw invalid('hostStaffId', 'The person to be visited does not exist or is not active');
  const hr = await hrContext(schoolId); const now = new Date(); const today = toUtcMidnight(localDateString(now, hr.tz));
  const expectedOn = body.expectedOn ?? today;
  if (expectedOn < today) throw invalid('expectedOn', 'The visit date cannot be in the past');
  if (body.checkInNow && expectedOn.getTime() !== today.getTime()) throw invalid('expectedOn', 'A walk-in is for today');
  if (body.checkInNow && !hasPermission(access.grants, 'security.visitors.check_in')) throw AppError.forbidden('You cannot check visitors in.');
  const { checkInNow, idType, ...fields } = body;
  const v = await VisitorLog.create({ ...fields, expectedOn, schoolId, passNumber: await passNumber(schoolId, hr.tz, now), recordedBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'visitors.register', resourceType: 'visitor_log', resourceId: v._id, changes: { passNumber: v.passNumber } });
  if (checkInNow) return checkIn(schoolId, actorId, v._id, { idType }, ctx);
  return { data: { visitor: v.toObject() } };
}
export async function checkIn(schoolId, actorId, id, { idType }, ctx) {
  const v = await VisitorLog.findOne({ _id: id, schoolId }); if (!v) throw AppError.notFound('Visitor not found.');
  if (!canMoveVisitor(v.status, 'checkedIn')) throw AppError.conflict(`A ${v.status} visitor cannot be checked in.`, 'INVALID_STATE_TRANSITION');
  const hr = await hrContext(schoolId); const today = toUtcMidnight(localDateString(new Date(), hr.tz));
  if (v.expectedOn.getTime() !== today.getTime()) throw AppError.conflict('This visit is not expected today.', 'WRONG_DAY');
  const host = await Staff.findOne({ _id: v.hostStaffId, schoolId, status: 'active' }).select('userId').lean();
  if (!host) throw AppError.conflict('The person being visited is no longer an active employee.', 'HOST_INACTIVE');
  const upd = await VisitorLog.findOneAndUpdate({ _id: id, schoolId, status: 'expected' }, { $set: { status: 'checkedIn', checkInAt: new Date(), checkedInBy: actorId, idType, verificationStatus: 'id_checked' } }, { new: true });
  if (!upd) throw AppError.conflict('The visitor was already processed.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: 'visitors.check_in', resourceType: 'visitor_log', resourceId: id, changes: { idType } });
  if (host.userId && dbReady()) await notifyUsers({ schoolId, userIds: [String(host.userId)], templateKey: 'visitor_arrived', dedupeKey: `visitor:${id}:arrived` });
  return { data: { visitor: upd.toObject() } };
}
export async function checkOut(schoolId, actorId, id, ctx) {
  const upd = await VisitorLog.findOneAndUpdate({ _id: id, schoolId, status: { $in: ['checkedIn', 'overdue'] } }, { $set: { status: 'checkedOut', checkOutAt: new Date(), checkedOutBy: actorId } }, { new: true });
  if (!upd) { if (!(await VisitorLog.exists({ _id: id, schoolId }))) throw AppError.notFound('Visitor not found.'); throw AppError.conflict('Only a visitor who is inside can be checked out.', 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action: 'visitors.check_out', resourceType: 'visitor_log', resourceId: id });
  return { data: { visitor: upd.toObject() } };
}
export async function denyEntry(schoolId, actorId, id, { reason }, ctx) {
  const upd = await VisitorLog.findOneAndUpdate({ _id: id, schoolId, status: 'expected' }, { $set: { status: 'denied', deniedReason: reason, deniedBy: actorId } }, { new: true });
  if (!upd) { if (!(await VisitorLog.exists({ _id: id, schoolId }))) throw AppError.notFound('Visitor not found.'); throw AppError.conflict('Entry can only be denied for an expected visitor who has not entered.', 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action: 'visitors.deny', resourceType: 'visitor_log', resourceId: id, reason });
  return { data: { visitor: upd.toObject() } };
}
/** Job: visitors still inside past the school's limit become "overdue" once, and the security supervisors are alerted. */
export async function markOverdueVisitors(now = new Date()) {
  let marked = 0;
  for (const school of await School.find({ status: 'active' }).select('_id').lean()) {
    const hr = await hrContext(school._id); const maxHours = hr.security?.visitorMaxHours ?? 8;
    const r = await VisitorLog.updateMany({ schoolId: school._id, status: 'checkedIn', checkInAt: { $lte: new Date(now.getTime() - maxHours * 3600000) } }, { $set: { status: 'overdue', overdueNotifiedAt: now } });
    if (r.modifiedCount) { marked += r.modifiedCount; await alertSecurity(school._id, `visitors:overdue:${now.toISOString().slice(0, 13)}`); }
  }
  return { marked };
}

// ---------------------------------------------------------------- vehicles
export async function recordVehicleEntry(schoolId, actorId, body, ctx) {
  const now = new Date(); const vehicleNumber = normaliseVehicleNumber(body.vehicleNumber);
  let log;
  try { log = await VehicleEntryLog.create({ ...body, vehicleNumber, schoolId, entryAt: now, retainUntil: new Date(now.getTime() + VEHICLE_LOG_RETENTION_DAYS * 86400000), recordedBy: actorId }); }
  catch (err) { if (dupKey(err)) throw AppError.conflict('This vehicle is already recorded as inside. Record its exit first.', 'ALREADY_INSIDE'); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'vehicle_log.entry', resourceType: 'vehicle_entry_log', resourceId: log._id });
  return { data: { entry: log.toObject() } };
}
export async function recordVehicleExit(schoolId, actorId, id, ctx) {
  const log = await VehicleEntryLog.findOneAndUpdate({ _id: id, schoolId, status: 'inside' }, { $set: { status: 'exited', exitAt: new Date(), exitRecordedBy: actorId } }, { new: true });
  if (!log) { if (!(await VehicleEntryLog.exists({ _id: id, schoolId }))) throw AppError.notFound('Entry not found.'); throw AppError.conflict('This vehicle is not recorded as inside.', 'NOT_INSIDE'); }
  await recordAudit(ctx, { schoolId, actorId, action: 'vehicle_log.exit', resourceType: 'vehicle_entry_log', resourceId: id });
  return { data: { entry: log.toObject() } };
}
export async function listVehicleLogs(schoolId, q) {
  const extra = { ...(q.vehicleNumber && { vehicleNumber: normaliseVehicleNumber(q.vehicleNumber) }), ...((q.from || q.to) && { entryAt: { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: new Date(q.to.getTime() + 86399999) }) } }) };
  const { items, meta } = await listScoped(VehicleEntryLog, schoolId, q, { filterFields: ['status'], sortFields: ['entryAt'], defaultSort: '-entryAt', extra });
  return { data: { entries: items }, meta };
}

// ---------------------------------------------------------------- incidents (restricted)
async function logMove(schoolId, actorId, id, from, set, action, ctx, note) {
  const next = set.status;
  const upd = await SecurityIncident.findOneAndUpdate({ _id: id, schoolId, status: { $in: from } }, { $set: set, $push: { history: { status: next, by: actorId, at: new Date(), note } } }, { new: true });
  if (!upd) { if (!(await SecurityIncident.exists({ _id: id, schoolId }))) throw AppError.notFound('Incident not found.'); throw AppError.conflict('The incident is not in a state that allows this.', 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action, resourceType: 'security_incident', resourceId: id, reason: note });
  return upd;
}
export async function reportIncident(schoolId, actorId, body, ctx, { system = false } = {}) {
  const num = `SEC-${pad(await nextSequence(schoolId, 'security_incident'), 5)}`;
  const inc = await SecurityIncident.create({ ...body, schoolId, incidentNumber: num, occurredAt: body.occurredAt ?? new Date(), reportedBy: actorId, system, history: [{ status: 'reported', by: actorId, at: new Date() }] });
  await recordAudit(ctx, { schoolId, actorId, action: 'security_incidents.report', resourceType: 'security_incident', resourceId: inc._id, changes: { incidentType: inc.incidentType } });
  await alertSecurity(schoolId, `security:${inc._id}:reported`);
  return { data: { incident: shapeIncident(inc.toObject(), { restricted: false, userId: actorId }) } };
}
/** Everyone sees their own reports; reviewers (read_restricted) see all. Descriptions and people are for reviewers and the reporter only. */
export async function listIncidents(schoolId, access, actorId, q) {
  const all = hasPermission(access.grants, 'security.incidents.read_restricted');
  const extra = all ? {} : { reportedBy: actorId };
  const { items, meta } = await listScoped(SecurityIncident, schoolId, q, { filterFields: ['status', 'incidentType'], sortFields: ['createdAt', 'occurredAt'], defaultSort: '-createdAt', extra, select: '-restrictedDescription -involvedPeople -evidenceDocumentIds -history' });
  return { data: { incidents: items }, meta };
}
export async function getIncident(schoolId, access, actorId, id) {
  const restricted = hasPermission(access.grants, 'security.incidents.read_restricted');
  const inc = await SecurityIncident.findOne({ _id: id, schoolId, ...(!restricted && { reportedBy: actorId }) }).lean();
  if (!inc) throw AppError.notFound('Incident not found.');
  return { data: { incident: shapeIncident(inc, { restricted, userId: actorId }) } };
}
export async function assignIncident(schoolId, actorId, id, { reviewerStaffId }, ctx) {
  const inc = await SecurityIncident.findOne({ _id: id, schoolId }).lean(); if (!inc) throw AppError.notFound('Incident not found.');
  const reviewer = await Staff.findOne({ _id: reviewerStaffId, schoolId, status: 'active' }).select('userId').lean();
  if (!reviewer?.userId) throw invalid('reviewerStaffId', 'The reviewer must be an active employee with a login');
  const conflict = reviewerConflict({ involvedPeople: inc.involvedPeople, reporterUserId: inc.reportedBy, reviewerStaffId, reviewerUserId: reviewer.userId });
  if (conflict) throw AppError.conflict(conflict, 'CONFLICT_OF_INTEREST');
  if (!canMoveIncident(inc.status, 'assigned')) throw AppError.conflict(`A ${inc.status} incident cannot be assigned.`, 'INVALID_STATE_TRANSITION');
  const upd = await logMove(schoolId, actorId, id, [inc.status], { status: 'assigned', assignedReviewerStaffId: reviewerStaffId, assignedReviewerUserId: reviewer.userId }, 'security_incidents.assign', ctx);
  return { data: { incident: upd.toObject() } };
}
export async function startInvestigation(schoolId, actorId, id, ctx) {
  const inc = await SecurityIncident.findOne({ _id: id, schoolId }).lean(); if (!inc) throw AppError.notFound('Incident not found.');
  if (String(inc.assignedReviewerUserId) !== String(actorId)) throw AppError.forbidden('Only the assigned reviewer can investigate this incident.');
  return { data: { incident: (await logMove(schoolId, actorId, id, ['assigned', 'escalated'], { status: 'underInvestigation' }, 'security_incidents.investigate', ctx)).toObject() } };
}
export async function escalateIncident(schoolId, actorId, id, { note }, ctx) {
  const upd = await logMove(schoolId, actorId, id, ['reported', 'assigned', 'underInvestigation'], { status: 'escalated' }, 'security_incidents.escalate', ctx, note);
  await alertSecurity(schoolId, `security:${id}:escalated`, { leadership: true });
  return { data: { incident: upd.toObject() } };
}
/** Only the assigned reviewer resolves (or a school-wide authority); it needs a written resolution. */
export async function resolveIncident(schoolId, grants, actorId, id, { resolution }, ctx) {
  const inc = await SecurityIncident.findOne({ _id: id, schoolId }).lean(); if (!inc) throw AppError.notFound('Incident not found.');
  const schoolWide = grants.some((g) => g.scope?.type === 'school');
  if (String(inc.assignedReviewerUserId) !== String(actorId) && !schoolWide) throw AppError.forbidden('Only the assigned reviewer can resolve this incident.');
  return { data: { incident: (await logMove(schoolId, actorId, id, ['assigned', 'underInvestigation', 'escalated'], { status: 'resolved', resolution }, 'security_incidents.resolve', ctx, resolution)).toObject() } };
}
export async function closeIncident(schoolId, actorId, id, ctx) { return { data: { incident: (await logMove(schoolId, actorId, id, ['resolved'], { status: 'closed' }, 'security_incidents.close', ctx)).toObject() } }; }
export async function uploadIncidentEvidence(schoolId, actorId, id, file, ctx) {
  const inc = await SecurityIncident.findOne({ _id: id, schoolId, reportedBy: { $exists: true } }).lean(); if (!inc) throw AppError.notFound('Incident not found.');
  if (['resolved', 'closed'].includes(inc.status)) throw AppError.conflict('Evidence cannot be added to a resolved incident.', 'INVALID_STATE_TRANSITION');
  const { data } = await storeDocument({ schoolId, actorId, ownerType: 'security_incident', ownerId: inc._id, category: 'evidence', file }, ctx);
  await SecurityIncident.updateOne({ _id: id }, { $addToSet: { evidenceDocumentIds: data.document._id } });
  return { data };
}
export async function incidentEvidenceLink(schoolId, actorId, id, docId, ctx) {
  const doc = await Document.findOne({ _id: docId, schoolId, ownerType: 'security_incident', ownerId: id }).lean(); if (!doc) throw AppError.notFound('Document not found.');
  return issueDownloadLink({ schoolId, actorId, doc }, ctx);
}

// ---------------------------------------------------------------- gate pickup verification
/** Minimal lookup: name, class and admission number. No date of birth, medical, fee or family data. */
export async function gateSearch(schoolId, { q }) {
  const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const students = await Student.find({ schoolId, status: 'active', $or: [{ firstName: rx }, { lastName: rx }, { admissionNumber: rx }] }).select('firstName lastName admissionNumber current').limit(10).lean();
  const [classes, sections] = await Promise.all([SchoolClass.find({ schoolId, _id: { $in: students.map((s) => s.current?.classId).filter(Boolean) } }).select('name').lean(), Section.find({ schoolId, _id: { $in: students.map((s) => s.current?.sectionId).filter(Boolean) } }).select('name').lean()]);
  const name = (list, id) => list.find((x) => String(x._id) === String(id))?.name;
  return { data: { students: students.map((s) => gateStudentView(s, name(classes, s.current?.classId), name(sections, s.current?.sectionId))) } };
}
/** Who may collect this child, by name and relationship only: no phone numbers. */
export async function gateReceivers(schoolId, studentId) {
  if (!(await Student.exists({ _id: studentId, schoolId, status: 'active' }))) throw AppError.notFound('Student not found.');
  const now = new Date();
  const [pickups, links] = await Promise.all([PickupAuthorization.find({ schoolId, studentId, active: true, $or: [{ validTo: null }, { validTo: { $gte: now } }] }).select('name relationship').lean(), StudentGuardian.find({ schoolId, studentId, active: true, verifiedAt: { $ne: null } }).select('guardianId relationship').lean()]);
  const guardians = await Guardian.find({ schoolId, _id: { $in: links.map((l) => l.guardianId) } }).select('firstName lastName').lean();
  return { data: { authorizedPickups: pickups.map((x) => ({ id: x._id, name: x.name, relationship: x.relationship })), guardians: guardians.map((g) => ({ id: g._id, name: `${g.firstName} ${g.lastName}`.trim(), relationship: links.find((l) => String(l.guardianId) === String(g._id))?.relationship })) } };
}
/**
 * Records releasing a child. Anyone not on the verified list is DENIED, logged, and raises a restricted security incident.
 * A repeated request with the same eventKey returns the original record.
 */
export async function releaseStudent(schoolId, actorId, body, ctx) {
  if (body.eventKey) { const prior = await PickupRelease.findOne({ schoolId, eventKey: body.eventKey }).lean(); if (prior) return { data: { release: prior, replayed: true } }; }
  if (!(await Student.exists({ _id: body.studentId, schoolId, status: 'active' }))) throw invalid('studentId', 'Student does not exist or is not active');
  const r = body.receiver; let ok = false; let reason = null;
  if (r.type === 'authorized_pickup') ok = Boolean(await PickupAuthorization.exists({ _id: r.pickupAuthorizationId, schoolId, studentId: body.studentId, active: true, $or: [{ validTo: null }, { validTo: { $gte: new Date() } }] }));
  else if (r.type === 'guardian') ok = Boolean(await StudentGuardian.exists({ schoolId, studentId: body.studentId, guardianId: r.guardianId, active: true, verifiedAt: { $ne: null } }));
  else reason = 'The person is not on the authorised list';
  if (!ok && !reason) reason = 'The person is not an authorised receiver for this child';
  let incidentId = null;
  if (!ok) {
    const { data } = await reportIncident(schoolId, actorId, { incidentType: 'unauthorized_pickup_attempt', location: 'Main gate', restrictedDescription: `Release of a student was refused: ${reason}. Presented as: ${r.personName ?? r.type}.`, involvedPeople: [{ kind: 'student', refId: body.studentId }, { kind: 'other', label: r.personName }] }, ctx, { system: true });
    incidentId = data.incident._id;
  }
  let rec;
  try { rec = await PickupRelease.create({ schoolId, studentId: body.studentId, result: ok ? 'released' : 'denied', receiver: r, method: body.method, note: body.note, at: new Date(), recordedBy: actorId, eventKey: body.eventKey, incidentId }); }
  catch (err) { if (dupKey(err)) return { data: { release: await PickupRelease.findOne({ schoolId, eventKey: body.eventKey }).lean(), replayed: true } }; throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: ok ? 'gate.release' : 'gate.release_denied', resourceType: 'student', resourceId: body.studentId, changes: { receiverType: r.type } });
  if (ok) await notifyStudentsAudience({ schoolId, studentIds: [body.studentId], templateKey: 'child_picked_up', dedupeKey: `gate:${rec._id}`, students: false });
  return { data: { release: rec.toObject(), replayed: false, denied: !ok, reason } };
}
export async function listReleases(schoolId, q) {
  const extra = { ...((q.from || q.to) && { at: { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: new Date(q.to.getTime() + 86399999) }) } }) };
  const { items, meta } = await listScoped(PickupRelease, schoolId, q, { filterFields: ['studentId', 'result'], sortFields: ['at'], defaultSort: '-at', extra });
  return { data: { releases: items }, meta };
}
export { emptyPage, isVisitorOverdue };
