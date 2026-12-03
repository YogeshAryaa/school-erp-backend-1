import { AppError } from '../../shared/errors/AppError.js';
import { listScoped } from '../../shared/database/scoped.js';
import { nextSequence, pad } from '../../shared/database/counter.js';
import { recordAudit } from '../audit/service.js';
import { hasPermission } from '../permissions/service.js';
import { Staff } from '../staff/model.js';
import { storeDocument, issueDownloadLink } from '../documents/service.js';
import { Document } from '../documents/model.js';
import { notifyUsers, dbReady } from '../notifications/service.js';
import { usersWithRoles } from '../transport/alerts.js';
import { Complaint } from './model.js';
import { SAFE_FIELDS, canMoveComplaint, canReadRestricted, investigatorConflict, shapeComplaint } from './rules.js';

const hist = (status, by, note) => ({ status, by, at: new Date(), note });
const invalid = (path, message) => AppError.validation([{ location: 'body', path, message }]);
/** Best effort and lazy: recipients are only looked up when notifications can actually be sent. Text is generic, never the matter. */
async function alert(schoolId, users, key) { if (!dbReady()) return; try { const userIds = typeof users === 'function' ? await users() : users; if (userIds.length) await notifyUsers({ schoolId, userIds, templateKey: 'confidential_matter', dedupeKey: key }); } catch { /* best effort */ } }

/** Anyone can raise a matter. */
export async function raise(schoolId, actorId, body, ctx) {
  if (body.subjectStaffIds?.length && await Staff.countDocuments({ _id: { $in: body.subjectStaffIds }, schoolId }) !== new Set(body.subjectStaffIds.map(String)).size) throw invalid('subjectStaffIds', 'One or more people named do not exist in this school');
  const c = await Complaint.create({ ...body, schoolId, caseNumber: `GR-${pad(await nextSequence(schoolId, 'complaint'), 5)}`, reportedBy: actorId, history: [hist('received', actorId)] });
  await recordAudit(ctx, { schoolId, actorId, action: 'complaints.raise', resourceType: 'complaint', resourceId: c._id, changes: { category: c.category, anonymous: c.anonymous } });
  await alert(schoolId, () => usersWithRoles(schoolId, ['HR_MANAGER']), `complaint:${c._id}:received`);
  return { data: { complaint: shapeComplaint(c, { restricted: false, isReporter: true }) } };
}
export async function mine(schoolId, actorId) {
  const rows = await Complaint.find({ schoolId, reportedBy: actorId }).select('-restrictedDescription -restrictedResolution -subjectStaffIds -evidenceDocumentIds -accessGrantedTo -assignedInvestigatorStaffId -history').sort({ createdAt: -1 }).limit(50).lean();
  return { data: { complaints: rows } };
}
/** The list is metadata only (number, category, status, priority): never the narrative, the people, or who reported it. */
export async function list(schoolId, actorId, q) {
  const { items, meta } = await listScoped(Complaint, schoolId, q, { filterFields: ['status', 'category'], sortFields: ['createdAt'], defaultSort: '-createdAt', select: SAFE_FIELDS });
  return { data: { complaints: items.map(({ assignedInvestigatorUserId, history, ...rest }) => rest) }, meta };
}
async function load(schoolId, access, actorId, id) {
  const c = await Complaint.findOne({ _id: id, schoolId }); if (!c) throw AppError.notFound('Case not found.');
  const me = await Staff.findOne({ schoolId, userId: actorId }).select('_id supervisorId').lean();
  if (me && c.subjectStaffIds.some((s) => String(s) === String(me._id))) throw AppError.notFound('Case not found.'); // a person named in a complaint can never see it
  const isReporter = String(c.reportedBy) === String(actorId);
  const restricted = canReadRestricted({ complaint: c, actorId, actorStaffId: me?._id, hasRestrictedRight: hasPermission(access.grants, 'grievances.read_restricted') });
  if (!restricted && !isReporter && !hasPermission(access.grants, 'grievances.read')) throw AppError.notFound('Case not found.');
  return { c, me, restricted, isReporter };
}
export async function get(schoolId, access, actorId, id, ctx) {
  const { c, restricted, isReporter } = await load(schoolId, access, actorId, id);
  if (restricted) await recordAudit(ctx, { schoolId, actorId, action: 'complaints.read_restricted', resourceType: 'complaint', resourceId: id });
  return { data: { complaint: shapeComplaint(c, { restricted, isReporter }) } };
}
async function move(schoolId, actorId, c, to, set, action, ctx, note, push = {}) {
  if (!canMoveComplaint(c.status, to)) throw AppError.conflict(`A ${c.status} case cannot become ${to}.`, 'INVALID_STATE_TRANSITION');
  const upd = await Complaint.findOneAndUpdate({ _id: c._id, schoolId, status: c.status }, { $set: { status: to, ...set }, $push: { history: hist(to, actorId, note) }, ...push }, { new: true });
  if (!upd) throw AppError.conflict('The case changed concurrently.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action, resourceType: 'complaint', resourceId: c._id, reason: note, changes: { from: c.status, to } });
  return upd;
}
/** Triage assigns an investigator who has no conflict of interest. Only people with the triage right (never a subject) can do it. */
export async function triage(schoolId, access, actorId, id, { assignedInvestigatorStaffId, priority }, ctx) {
  const { c } = await load(schoolId, access, actorId, id);
  const inv = await Staff.findOne({ _id: assignedInvestigatorStaffId, schoolId, status: 'active' }).select('userId supervisorId').lean(); if (!inv?.userId) throw invalid('assignedInvestigatorStaffId', 'The investigator must be an active employee with a login');
  const subjects = await Staff.find({ schoolId, _id: { $in: c.subjectStaffIds } }).select('supervisorId').lean();
  const conflict = investigatorConflict({ subjects: subjects.map((s) => ({ staffId: s._id, supervisorId: s.supervisorId })), investigator: { staffId: assignedInvestigatorStaffId, userId: inv.userId, supervisorId: inv.supervisorId }, reporterUserId: c.reportedBy });
  if (conflict) throw AppError.conflict(conflict, 'CONFLICT_OF_INTEREST');
  const upd = await move(schoolId, actorId, c, 'triaged', { assignedInvestigatorStaffId, assignedInvestigatorUserId: inv.userId, priority }, 'complaints.triage', ctx);
  await alert(schoolId, [String(inv.userId)], `complaint:${id}:assigned`);
  return { data: { complaint: shapeComplaint(upd, { restricted: true, isReporter: false }) } };
}
const isInvestigator = (c, actorId) => c.assignedInvestigatorUserId && String(c.assignedInvestigatorUserId) === String(actorId);
export async function start(schoolId, access, actorId, id, ctx) {
  const { c } = await load(schoolId, access, actorId, id); if (!isInvestigator(c, actorId)) throw AppError.forbidden('Only the assigned investigator can start the investigation.');
  return { data: { complaint: shapeComplaint(await move(schoolId, actorId, c, 'investigating', {}, 'complaints.start', ctx), { restricted: true, isReporter: false }) } };
}
/** Escalation grants THIS case to the school's leadership (case-level access, not a standing right) and alerts them generically. */
export async function escalate(schoolId, access, actorId, id, { reason }, ctx) {
  const { c, restricted } = await load(schoolId, access, actorId, id); if (!isInvestigator(c, actorId) && !(restricted && hasPermission(access.grants, 'grievances.triage'))) throw AppError.forbidden('Only the investigator or a case handler can escalate.');
  const leaders = (await usersWithRoles(schoolId, ['PRINCIPAL', 'SCHOOL_ADMIN'])).filter((u) => String(u) !== String(c.reportedBy));
  const named = await Staff.find({ schoolId, _id: { $in: c.subjectStaffIds }, userId: { $in: leaders } }).select('userId').lean(); // a leader who is named in the case is not given it
  const grant = leaders.filter((u) => !named.some((n) => String(n.userId) === String(u)));
  const upd = await move(schoolId, actorId, c, 'escalated', {}, 'complaints.escalate', ctx, reason, { $addToSet: { accessGrantedTo: { $each: grant } } });
  await alert(schoolId, grant, `complaint:${id}:escalated`);
  return { data: { complaint: shapeComplaint(upd, { restricted: true, isReporter: false }) } };
}
export async function resolve(schoolId, access, actorId, id, { restrictedResolution }, ctx) {
  const { c } = await load(schoolId, access, actorId, id); if (!isInvestigator(c, actorId) && !c.accessGrantedTo.some((u) => String(u) === String(actorId))) throw AppError.forbidden('Only the investigator, or someone granted this case, can resolve it.');
  return { data: { complaint: shapeComplaint(await move(schoolId, actorId, c, 'resolved', { restrictedResolution }, 'complaints.resolve', ctx, 'resolved'), { restricted: true, isReporter: false }) } };
}
export async function close(schoolId, access, actorId, id, ctx) {
  const { c } = await load(schoolId, access, actorId, id); return { data: { complaint: shapeComplaint(await move(schoolId, actorId, c, 'closed', {}, 'complaints.close', ctx), { restricted: true, isReporter: false }) } };
}
export async function uploadEvidence(schoolId, access, actorId, id, file, ctx) {
  const { c, restricted, isReporter } = await load(schoolId, access, actorId, id); if (!restricted && !isReporter) throw AppError.notFound('Case not found.');
  if (['resolved', 'closed'].includes(c.status)) throw AppError.conflict('Evidence cannot be added to a resolved case.', 'INVALID_STATE_TRANSITION');
  const { data } = await storeDocument({ schoolId, actorId, ownerType: 'complaint', ownerId: c._id, category: 'evidence', file }, ctx);
  await Complaint.updateOne({ _id: id }, { $addToSet: { evidenceDocumentIds: data.document._id } }); return { data };
}
export async function evidenceLink(schoolId, access, actorId, id, docId, ctx) {
  const { c, restricted } = await load(schoolId, access, actorId, id); if (!restricted) throw AppError.notFound('Case not found.');
  const doc = await Document.findOne({ _id: docId, schoolId, ownerType: 'complaint', ownerId: c._id }).lean(); if (!doc) throw AppError.notFound('Document not found.');
  return issueDownloadLink({ schoolId, actorId, doc }, ctx);
}
