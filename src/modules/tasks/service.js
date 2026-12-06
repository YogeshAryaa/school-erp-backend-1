import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, assertSameSchoolRef, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { hasPermission } from '../permissions/service.js';
import { Staff } from '../staff/model.js';
import { Department } from '../departments/model.js';
import { Location } from '../locations/model.js';
import { Document } from '../documents/model.js';
import { storeDocument, issueDownloadLink } from '../documents/service.js';
import { notifyUsers, dbReady } from '../notifications/service.js';
import { assertStaffVisible, requireOwnStaff, staffVisibility } from '../hr/access.js';
import { Task, TaskEvent, TaskTemplate } from './model.js';
import { OPEN_STATES, assertMove, buildTaskFilter, missingRequiredItems, PRIORITY_RANK } from './rules.js';

const emptyPage = { page: 1, limit: 0, total: 0, totalPages: 0 };
const invalid = (path, message) => AppError.validation([{ location: 'body', path, message }]);
const event = (schoolId, taskId, type, by, extra = {}) => TaskEvent.create({ schoolId, taskId, type, by, ...extra });

// ---------------- visibility
async function visibility(schoolId, grants) {
  const actor = grants[0]?.actorId;
  const me = await Staff.findOne({ schoolId, userId: actor, status: { $in: ['active', 'resigned'] } }).select('_id departmentId').lean();
  const needsReports = grants.some((g) => g.scope?.type === 'assigned_records');
  const deptRefs = grants.flatMap((g) => (g.scope?.type === 'department' ? g.scope.refs ?? [] : []));
  const [reportIds, deptStaffIds] = await Promise.all([needsReports && me ? Staff.distinct('_id', { schoolId, supervisorId: me._id }) : [], deptRefs.length ? Staff.distinct('_id', { schoolId, departmentId: { $in: deptRefs } }) : []]);
  return { me, scope: buildTaskFilter(grants, { meId: me?._id ?? null, meDeptId: me?.departmentId ?? null, reportIds, deptStaffIds }) };
}
async function loadVisible(schoolId, grants, id) {
  const { me, scope } = await visibility(schoolId, grants);
  if (scope.mode === 'none') throw AppError.notFound('Task not found.');
  const t = await Task.findOne({ _id: id, schoolId, ...(scope.mode === 'filter' && scope.filter) });
  if (!t) throw AppError.notFound('Task not found.');
  return { task: t, me };
}
const assertAssignee = (task, me) => { if (!me || !task.assigneeStaffId || String(task.assigneeStaffId) !== String(me._id)) throw AppError.forbidden('This task is not assigned to you.'); };
async function notifyAssignee(schoolId, staffId, key) {
  if (!dbReady() || !staffId) return;
  const s = await Staff.findOne({ _id: staffId, schoolId }).select('userId').lean();
  if (s?.userId) await notifyUsers({ schoolId, userIds: [String(s.userId)], templateKey: 'task_assigned', dedupeKey: key });
}

// ---------------- templates
export const listTemplates = async (schoolId, q) => { const { items, meta } = await listScoped(TaskTemplate, schoolId, q, { filterFields: ['category', 'status'], searchFields: ['name'], sortFields: ['name', 'createdAt'], defaultSort: 'name' }); return { data: { templates: items }, meta }; };
export async function createTemplate(schoolId, actorId, body, ctx) {
  const t = await TaskTemplate.create({ ...body, schoolId });
  await recordAudit(ctx, { schoolId, actorId, action: 'task_templates.create', resourceType: 'task_template', resourceId: t._id });
  return { data: { template: t.toObject() } };
}
export async function updateTemplate(schoolId, actorId, id, body, ctx) {
  const t = await getOr404(TaskTemplate, schoolId, id, 'Task template'); const before = t.toObject(); t.set(body); await t.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'task_templates.update', resourceType: 'task_template', resourceId: id, changes: changedFields(before, t.toObject(), ['name', 'description', 'checklist', 'defaultPriority', 'requiresVerification', 'evidenceRequired']) });
  return { data: { template: t.toObject() } };
}
export async function archiveTemplate(schoolId, actorId, id, ctx) {
  const t = await getOr404(TaskTemplate, schoolId, id, 'Task template'); t.status = 'archived'; await t.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'task_templates.archive', resourceType: 'task_template', resourceId: id });
  return { data: { template: t.toObject() } };
}

// ---------------- creation
/** Merges a template's defaults under explicit values. */
export async function resolveTemplate(schoolId, body) {
  const tpl = body.templateId ? await TaskTemplate.findOne({ _id: body.templateId, schoolId, status: 'active' }).lean() : null;
  if (body.templateId && !tpl) throw invalid('templateId', 'Template does not exist in this school');
  return { title: body.title ?? tpl.name, description: body.description ?? tpl?.description ?? '', category: body.category ?? tpl.category, priority: body.priority ?? tpl?.defaultPriority ?? 'normal',
    requiresVerification: body.requiresVerification ?? tpl?.requiresVerification ?? true, evidenceRequired: body.evidenceRequired ?? tpl?.evidenceRequired ?? false,
    checklist: (body.checklist ?? tpl?.checklist ?? []).map((c) => ({ label: c.label, required: c.required ?? true, done: false })), templateId: tpl?._id ?? null };
}
async function validateAssignee(schoolId, grants, body) {
  if (body.locationId) await assertSameSchoolRef(Location, schoolId, body.locationId, 'locationId', { status: 'active' });
  if (body.assigneeDepartmentId) await assertSameSchoolRef(Department, schoolId, body.assigneeDepartmentId, 'assigneeDepartmentId', { status: 'active' });
  if (body.assigneeStaffId) { const s = await assertStaffVisible(schoolId, grants, body.assigneeStaffId, 'status'); if (s.status !== 'active') throw invalid('assigneeStaffId', 'The assignee is not an active employee'); }
}

export async function createTask(schoolId, grants, actorId, body, ctx) {
  if (body.dueAt <= new Date(Date.now() - 60000)) throw invalid('dueAt', 'The due date must not be in the past');
  const merged = await resolveTemplate(schoolId, body);
  await validateAssignee(schoolId, grants, body);
  const t = await Task.create({ ...merged, schoolId, locationId: body.locationId ?? null, assigneeStaffId: body.assigneeStaffId ?? null, assigneeDepartmentId: body.assigneeDepartmentId ?? null, dueAt: body.dueAt, createdBy: actorId });
  await event(schoolId, t._id, 'created', actorId);
  await recordAudit(ctx, { schoolId, actorId, action: 'tasks.create', resourceType: 'task', resourceId: t._id, changes: { priority: t.priority, assigned: Boolean(t.assigneeStaffId || t.assigneeDepartmentId) } });
  await notifyAssignee(schoolId, t.assigneeStaffId, `task:${t._id}:assigned:0`);
  return { data: { task: t.toObject() } };
}

/** Any employee can report a hygiene/maintenance problem. It arrives unassigned for a supervisor to triage. Critical needs a supervisor. */
export async function reportProblem(schoolId, actorId, body, ctx) {
  const me = await requireOwnStaff(schoolId, actorId, '_id');
  if (body.locationId) await assertSameSchoolRef(Location, schoolId, body.locationId, 'locationId', { status: 'active' });
  const priority = body.priority ?? 'normal';
  const due = new Date(Date.now() + (priority === 'high' ? 4 : 24) * 3600000);
  const t = await Task.create({ schoolId, title: body.title, description: body.description ?? '', category: body.category, priority, locationId: body.locationId ?? null, reportedByStaffId: me._id, dueAt: due, requiresVerification: true, createdBy: actorId });
  await event(schoolId, t._id, 'reported', actorId);
  await recordAudit(ctx, { schoolId, actorId, action: 'tasks.report', resourceType: 'task', resourceId: t._id, changes: { category: t.category, priority } });
  return { data: { task: t.toObject() } };
}

// ---------------- reading
const sortByUrgency = (a, b) => PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority] || a.dueAt - b.dueAt;
export async function listTasks(schoolId, grants, query) {
  const { scope } = await visibility(schoolId, grants);
  if (scope.mode === 'none') return { data: { tasks: [] }, meta: emptyPage };
  const extra = { ...(scope.mode === 'filter' && { $and: [scope.filter] }) };
  if (query.overdue) { extra.status = { $in: OPEN_STATES }; extra.dueAt = { $lt: new Date() }; }
  if (query.dueBefore || query.dueAfter) extra.dueAt = { ...extra.dueAt, ...(query.dueBefore && { $lt: query.dueBefore }), ...(query.dueAfter && { $gt: query.dueAfter }) };
  const { items, meta } = await listScoped(Task, schoolId, query, { filterFields: ['status', 'priority', 'category', 'assigneeStaffId', 'locationId'], searchFields: ['title'], sortFields: ['dueAt', 'createdAt', 'priority'], defaultSort: 'dueAt', extra });
  return { data: { tasks: query.overdue ? [...items].sort(sortByUrgency) : items }, meta };
}
export async function myTasks(schoolId, actorId) {
  const me = await requireOwnStaff(schoolId, actorId, '_id departmentId');
  const rows = await Task.find({ schoolId, status: { $in: [...OPEN_STATES, 'completed'] }, $or: [{ assigneeStaffId: me._id }, ...(me.departmentId ? [{ assigneeStaffId: null, assigneeDepartmentId: me.departmentId, status: 'open' }] : [])] }).sort({ dueAt: 1 }).limit(100).lean();
  return { data: { assigned: rows.filter((t) => String(t.assigneeStaffId) === String(me._id)), claimable: rows.filter((t) => !t.assigneeStaffId) } };
}
export async function getTask(schoolId, grants, id) {
  const { task } = await loadVisible(schoolId, grants, id);
  const [events, evidence] = await Promise.all([TaskEvent.find({ schoolId, taskId: task._id }).sort({ at: 1 }).lean(), Document.find({ schoolId, ownerType: 'task', ownerId: task._id }).select('category originalName mimeType sizeBytes createdAt').lean()]);
  return { data: { task: task.toObject(), events, evidence } };
}

// ---------------- assignment
export async function assignTask(schoolId, grants, actorId, id, body, ctx) {
  const { task } = await loadVisible(schoolId, grants, id);
  if (!OPEN_STATES.includes(task.status)) throw AppError.conflict('Only open, in-progress or paused tasks can be reassigned.', 'INVALID_STATE_TRANSITION');
  await validateAssignee(schoolId, grants, body);
  const from = { staff: task.assigneeStaffId, dept: task.assigneeDepartmentId };
  const set = { assigneeStaffId: body.assigneeStaffId ?? null, assigneeDepartmentId: body.assigneeDepartmentId ?? null };
  if (task.status !== 'open' && String(body.assigneeStaffId ?? '') !== String(from.staff ?? '')) { set.status = 'open'; set.startedAt = null; } // a different person starts afresh
  const upd = await Task.findOneAndUpdate({ _id: id, schoolId, status: task.status }, { $set: set }, { new: true });
  if (!upd) throw AppError.conflict('The task changed concurrently.', 'VERSION_CONFLICT');
  await event(schoolId, id, 'assigned', actorId, { fromStatus: task.status, toStatus: upd.status, note: body.note });
  await recordAudit(ctx, { schoolId, actorId, action: 'tasks.assign', resourceType: 'task', resourceId: id, changes: { to: String(body.assigneeStaffId ?? body.assigneeDepartmentId), from: String(from.staff ?? from.dept ?? '') } });
  await notifyAssignee(schoolId, upd.assigneeStaffId, `task:${id}:assigned:${await TaskEvent.countDocuments({ taskId: id, type: 'assigned' })}`);
  return { data: { task: upd.toObject() } };
}
export async function claimTask(schoolId, actorId, id, ctx) {
  const me = await requireOwnStaff(schoolId, actorId, '_id departmentId');
  if (!me.departmentId) throw AppError.conflict('You are not in a department, so there is no pool to claim from.', 'NO_DEPARTMENT');
  const t = await Task.findOneAndUpdate({ _id: id, schoolId, status: 'open', assigneeStaffId: null, assigneeDepartmentId: me.departmentId }, { $set: { assigneeStaffId: me._id } }, { new: true });
  if (!t) throw AppError.conflict('This task is not available to claim (it may have been claimed already).', 'NOT_CLAIMABLE');
  await event(schoolId, id, 'claimed', actorId);
  await recordAudit(ctx, { schoolId, actorId, action: 'tasks.claim', resourceType: 'task', resourceId: id });
  return { data: { task: t.toObject() } };
}

// ---------------- execution (assignee only; each step is an atomic status claim)
async function step(schoolId, grants, actorId, id, to, ctx, { set = {}, note, from, assignee = true } = {}) {
  const { task, me } = await loadVisible(schoolId, grants, id);
  if (assignee) assertAssignee(task, me);
  assertMove(task.status, to);
  const upd = await Task.findOneAndUpdate({ _id: id, schoolId, status: task.status }, { $set: { status: to, ...set } }, { new: true });
  if (!upd) throw AppError.conflict('The task changed concurrently.', 'VERSION_CONFLICT');
  await event(schoolId, id, to, actorId, { fromStatus: task.status, toStatus: to, note });
  await recordAudit(ctx, { schoolId, actorId, action: `tasks.${to}`, resourceType: 'task', resourceId: id, changes: { from: task.status } });
  return { task: upd, before: task };
}
export const startTask = async (s, g, a, id, ctx) => ({ data: { task: (await step(s, g, a, id, 'in_progress', ctx, { set: { startedAt: new Date() } })).task.toObject() } });
export const pauseTask = async (s, g, a, id, { note }, ctx) => ({ data: { task: (await step(s, g, a, id, 'paused', ctx, { note })).task.toObject() } });
export const resumeTask = async (s, g, a, id, ctx) => { // paused -> in_progress
  const { task, me } = await loadVisible(s, g, id); assertAssignee(task, me);
  if (task.status !== 'paused') throw AppError.conflict('Only a paused task can be resumed.', 'INVALID_STATE_TRANSITION');
  return { data: { task: (await step(s, g, a, id, 'in_progress', ctx)).task.toObject() } };
};

export async function updateChecklist(schoolId, grants, actorId, id, { items }, ctx) {
  const { task, me } = await loadVisible(schoolId, grants, id); assertAssignee(task, me);
  if (task.status !== 'in_progress') throw AppError.conflict('Start the task before ticking its checklist.', 'INVALID_STATE_TRANSITION');
  for (const it of items) if (!task.checklist[it.index]) throw invalid('items', `No checklist item at position ${it.index}`);
  const set = Object.fromEntries(items.flatMap((it) => [[`checklist.${it.index}.done`, it.done], [`checklist.${it.index}.doneAt`, it.done ? new Date() : null]]));
  const upd = await Task.findOneAndUpdate({ _id: id, schoolId, status: 'in_progress', assigneeStaffId: me._id }, { $set: set }, { new: true });
  if (!upd) throw AppError.conflict('The task changed concurrently.', 'VERSION_CONFLICT');
  await event(schoolId, id, 'checklist', actorId, { note: `${items.length} item(s) updated` });
  return { data: { task: upd.toObject() } };
}

/** Completion needs every required checklist item ticked and, where required, evidence. Tasks that need no verification are finished here. */
export async function completeTask(schoolId, grants, actorId, id, { notes }, ctx) {
  const { task, me } = await loadVisible(schoolId, grants, id); assertAssignee(task, me);
  assertMove(task.status, 'completed');
  const missing = missingRequiredItems(task.checklist);
  if (missing.length) { const e = AppError.conflict(`${missing.length} required checklist item(s) are not done.`, 'CHECKLIST_INCOMPLETE'); e.details = missing.map((label) => ({ path: 'checklist', message: label })); throw e; }
  if (task.evidenceRequired && !(await Document.exists({ schoolId, ownerType: 'task', ownerId: task._id }))) throw AppError.conflict('Attach evidence (a photo) before completing this task.', 'EVIDENCE_REQUIRED');
  const finalState = task.requiresVerification ? 'completed' : 'verified';
  const upd = await Task.findOneAndUpdate({ _id: id, schoolId, status: 'in_progress', assigneeStaffId: me._id }, { $set: { status: finalState, completedAt: new Date(), completionNotes: notes, ...(finalState === 'verified' && { verifiedAt: new Date(), verificationResult: 'pass', verificationNotes: 'verification not required' }) } }, { new: true });
  if (!upd) throw AppError.conflict('The task changed concurrently.', 'VERSION_CONFLICT');
  await event(schoolId, id, 'completed', actorId, { fromStatus: 'in_progress', toStatus: finalState, note: notes });
  await recordAudit(ctx, { schoolId, actorId, action: 'tasks.complete', resourceType: 'task', resourceId: id, changes: { needsVerification: task.requiresVerification } });
  return { data: { task: upd.toObject() } };
}

/** Verification by a supervisor who is not the assignee. A failed check sends the task back to the worker with notes. */
export async function verifyTask(schoolId, grants, actorId, id, body, ctx) {
  const { task, me } = await loadVisible(schoolId, grants, id);
  if (task.status !== 'completed') throw AppError.conflict('Only completed tasks can be verified.', 'INVALID_STATE_TRANSITION');
  if (me && task.assigneeStaffId && String(me._id) === String(task.assigneeStaffId)) throw AppError.forbidden('You cannot verify your own work.', 'SEPARATION_OF_DUTIES');
  const pass = body.result === 'pass';
  const upd = await Task.findOneAndUpdate({ _id: id, schoolId, status: 'completed' }, { $set: { status: pass ? 'verified' : 'in_progress', verifiedBy: actorId, verifiedAt: new Date(), verificationResult: body.result, verificationNotes: body.notes }, ...(pass ? {} : { $inc: { reopenCount: 1 } }) }, { new: true });
  if (!upd) throw AppError.conflict('The task changed concurrently.', 'VERSION_CONFLICT');
  await event(schoolId, id, pass ? 'verified' : 'verification_failed', actorId, { fromStatus: 'completed', toStatus: upd.status, note: body.notes });
  await recordAudit(ctx, { schoolId, actorId, action: `tasks.verify_${body.result}`, resourceType: 'task', resourceId: id, reason: body.notes });
  if (!pass) await notifyAssignee(schoolId, upd.assigneeStaffId, `task:${id}:reopened:${upd.reopenCount}`);
  return { data: { task: upd.toObject() } };
}

export async function cancelTask(schoolId, grants, actorId, id, { reason }, ctx) {
  const { task } = await loadVisible(schoolId, grants, id);
  assertMove(task.status, 'cancelled');
  const upd = await Task.findOneAndUpdate({ _id: id, schoolId, status: task.status }, { $set: { status: 'cancelled' } }, { new: true });
  if (!upd) throw AppError.conflict('The task changed concurrently.', 'VERSION_CONFLICT');
  await event(schoolId, id, 'cancelled', actorId, { fromStatus: task.status, toStatus: 'cancelled', note: reason });
  await recordAudit(ctx, { schoolId, actorId, action: 'tasks.cancel', resourceType: 'task', resourceId: id, reason });
  return { data: { task: upd.toObject() } };
}

// ---------------- evidence (private documents; the assignee uploads, supervisors view)
export async function uploadEvidence(schoolId, grants, actorId, id, file, ctx) {
  const { task, me } = await loadVisible(schoolId, grants, id); assertAssignee(task, me);
  if (!['in_progress', 'completed'].includes(task.status)) throw AppError.conflict('Evidence can be added while the task is in progress or awaiting verification.', 'INVALID_STATE_TRANSITION');
  return storeDocument({ schoolId, actorId, ownerType: 'task', ownerId: task._id, category: 'evidence', file }, ctx);
}
export async function evidenceLink(schoolId, grants, actorId, id, docId, ctx) {
  const { task } = await loadVisible(schoolId, grants, id);
  const doc = await Document.findOne({ _id: docId, schoolId, ownerType: 'task', ownerId: task._id }).lean();
  if (!doc) throw AppError.notFound('Document not found.');
  return issueDownloadLink({ schoolId, actorId, doc }, ctx);
}
export { staffVisibility, hasPermission };
