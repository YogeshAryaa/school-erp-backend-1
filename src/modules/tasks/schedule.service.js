import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, assertSameSchoolRef } from '../../shared/database/scoped.js';
import { toUtcMidnight, localDateString } from '../../shared/utils/dates.js';
import { recordAudit } from '../audit/service.js';
import { School } from '../schools/model.js';
import { Staff } from '../staff/model.js';
import { Department } from '../departments/model.js';
import { Location } from '../locations/model.js';
import { notifyUsers, dbReady } from '../notifications/service.js';
import { hrContext, workingDays } from '../hr/context.js';
import { addDaysYmd, zonedToUtc } from '../hr/rules.js';
import { Task, TaskEvent, TaskSchedule } from './model.js';
import { resolveTemplate } from './service.js';
import { escalationDue, occurrencesBetween, OPEN_STATES } from './rules.js';

const ymd = (d) => d.toISOString().slice(0, 10);

export const listSchedules = async (schoolId, q) => { const { items, meta } = await listScoped(TaskSchedule, schoolId, q, { filterFields: ['status'], sortFields: ['createdAt'], defaultSort: '-createdAt' }); return { data: { schedules: items }, meta }; };

export async function createSchedule(schoolId, actorId, body, ctx) {
  const merged = await resolveTemplate(schoolId, body);
  if (body.locationId) await assertSameSchoolRef(Location, schoolId, body.locationId, 'locationId', { status: 'active' });
  if (body.assigneeDepartmentId) await assertSameSchoolRef(Department, schoolId, body.assigneeDepartmentId, 'assigneeDepartmentId', { status: 'active' });
  if (body.assigneeStaffId) await assertSameSchoolRef(Staff, schoolId, body.assigneeStaffId, 'assigneeStaffId', { status: 'active' });
  const s = await TaskSchedule.create({ schoolId, templateId: merged.templateId, title: merged.title, description: merged.description, category: merged.category, priority: merged.priority, locationId: body.locationId ?? null,
    assigneeStaffId: body.assigneeStaffId ?? null, assigneeDepartmentId: body.assigneeDepartmentId ?? null, recurrence: body.recurrence, startDate: body.startDate, endDate: body.endDate ?? null, skipNonWorkingDays: body.skipNonWorkingDays ?? true,
    requiresVerification: merged.requiresVerification, evidenceRequired: merged.evidenceRequired, checklist: merged.checklist.map((c) => ({ label: c.label, required: c.required })), createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'task_schedules.create', resourceType: 'task_schedule', resourceId: s._id, changes: { freq: s.recurrence.freq } });
  return { data: { schedule: s.toObject() } };
}
async function setStatus(schoolId, actorId, id, from, to, ctx) {
  const s = await TaskSchedule.findOneAndUpdate({ _id: id, schoolId, status: { $in: from } }, { $set: { status: to } }, { new: true });
  if (!s) { await getOr404(TaskSchedule, schoolId, id, 'Schedule'); throw AppError.conflict(`Cannot change this schedule to ${to}.`, 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action: `task_schedules.${to}`, resourceType: 'task_schedule', resourceId: id });
  return { data: { schedule: s.toObject() } };
}
export const pauseSchedule = (s, a, id, ctx) => setStatus(s, a, id, ['active'], 'paused', ctx);
export const resumeSchedule = (s, a, id, ctx) => setStatus(s, a, id, ['paused'], 'active', ctx);
export const endSchedule = (s, a, id, ctx) => setStatus(s, a, id, ['active', 'paused'], 'ended', ctx);

/**
 * Job: creates tasks for each active schedule for today and tomorrow (school-local). The unique (schedule, date) key makes it idempotent,
 * so reruns, overlapping runs and catching up after downtime never create a task twice. Non-working days are skipped when asked.
 */
export async function generateRecurringTasks(now = new Date()) {
  let created = 0;
  for (const school of await School.find({ status: 'active' }).select('_id').lean()) {
    const schoolId = school._id; const schedules = await TaskSchedule.find({ schoolId, status: 'active' }).lean();
    if (!schedules.length) continue;
    const hr = await hrContext(schoolId); const today = localDateString(now, hr.tz); const horizon = addDaysYmd(today, 1);
    const working = new Set(await workingDays(schoolId, hr, toUtcMidnight(today), toUtcMidnight(horizon)));
    for (const s of schedules) {
      const start = ymd(s.startDate); const end = s.endDate ? ymd(s.endDate) : null;
      if (end && end < today) { await TaskSchedule.updateOne({ _id: s._id, status: 'active' }, { $set: { status: 'ended' } }); continue; }
      const from = s.lastGeneratedThrough ? addDaysYmd(ymd(s.lastGeneratedThrough), 1) : today;
      for (const d of occurrencesBetween({ recurrence: s.recurrence, startDate: start, endDate: end }, from < today ? today : from, horizon)) {
        if (s.skipNonWorkingDays && !working.has(d)) continue;
        try {
          const t = await Task.create({ schoolId, scheduleId: s._id, occurrenceDate: toUtcMidnight(d), templateId: s.templateId, title: s.title, description: s.description, category: s.category, priority: s.priority, locationId: s.locationId,
            assigneeStaffId: s.assigneeStaffId, assigneeDepartmentId: s.assigneeDepartmentId, dueAt: zonedToUtc(d, s.recurrence.timeOfDay, hr.tz), requiresVerification: s.requiresVerification, evidenceRequired: s.evidenceRequired,
            checklist: s.checklist.map((c) => ({ label: c.label, required: c.required, done: false })), createdBy: s.createdBy });
          await TaskEvent.create({ schoolId, taskId: t._id, type: 'created', by: null, note: 'generated from schedule' });
          created += 1;
        } catch (err) { if (err.code !== 11000) throw err; }
      }
      await TaskSchedule.updateOne({ _id: s._id }, { $set: { lastGeneratedThrough: toUtcMidnight(horizon) } });
    }
  }
  return { created };
}

/**
 * Job: high/critical tasks overdue past the school's threshold are escalated ONCE (atomic on escalatedAt) to the assignee's
 * supervisor, else the department head. The notification is generic; the task id travels as data.
 */
export async function escalateOverdueTasks(now = new Date()) {
  let escalated = 0;
  for (const school of await School.find({ status: 'active' }).select('_id').lean()) {
    const schoolId = school._id; const hr = await hrContext(schoolId); const minutes = hr.tasks.escalationAfterMinutes ?? 30;
    const candidates = await Task.find({ schoolId, status: { $in: OPEN_STATES }, priority: { $in: ['high', 'critical'] }, escalatedAt: { $exists: false }, dueAt: { $lte: new Date(now.getTime() - minutes * 60000) } }).limit(500).lean();
    for (const t of candidates.filter((x) => escalationDue(x, now, minutes))) {
      const assignee = t.assigneeStaffId ? await Staff.findOne({ _id: t.assigneeStaffId, schoolId }).select('supervisorId departmentId').lean() : null;
      const deptId = t.assigneeDepartmentId ?? assignee?.departmentId;
      const supervisor = assignee?.supervisorId ? await Staff.findOne({ _id: assignee.supervisorId, schoolId }).select('userId').lean() : null;
      const head = !supervisor?.userId && deptId ? await Department.findOne({ _id: deptId, schoolId }).select('headStaffId').lean().then((d) => (d?.headStaffId ? Staff.findOne({ _id: d.headStaffId, schoolId }).select('userId').lean() : null)) : null;
      const recipients = [supervisor?.userId, head?.userId].filter(Boolean);
      const claimed = await Task.findOneAndUpdate({ _id: t._id, escalatedAt: { $exists: false }, status: { $in: OPEN_STATES } }, { $set: { escalatedAt: now, escalatedTo: recipients } }, { new: true });
      if (!claimed) continue;
      await TaskEvent.create({ schoolId, taskId: t._id, type: 'escalated', by: null, note: recipients.length ? 'notified supervisor' : 'no supervisor or department head found' });
      if (recipients.length && dbReady()) await notifyUsers({ schoolId, userIds: recipients.map(String), templateKey: 'task_escalated', dedupeKey: `task:${t._id}:escalated`, data: { taskId: String(t._id) } });
      escalated += 1;
    }
  }
  return { escalated };
}
