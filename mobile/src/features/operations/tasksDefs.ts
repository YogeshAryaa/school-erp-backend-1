import type { ActionDef, FieldDef, ModuleDef } from '../../engine/types';
import { opts } from '../../engine/types';
import { formatDate, humanize, statusTone } from '../../lib/format';
import { staffSource } from '../../lib/sources';
import { departmentSource, locationSource } from '../people/staff';
import { MyTasksScreen, ReportProblemScreen, TaskScreen } from './tasks';
import { scheduleToBody, weekdayOptions } from './taskLogic';

const badge = (s: any) => (s ? { text: humanize(String(s)), tone: statusTone(s) } : undefined);
const idOf = (d: any) => d?._id ?? d?.id;
const CATEGORIES = ['housekeeping', 'helper', 'maintenance', 'hygiene', 'general'];
const PRIORITIES = ['low', 'normal', 'high', 'critical'];
const templateSource = { path: '/task-templates', query: { status: 'active' }, label: (r: any) => r?.name ?? 'Template' };

const checklistLines: FieldDef = { kind: 'lines', name: 'checklist', label: 'Checklist (up to 30)', itemLabel: 'Step', item: [{ kind: 'text', name: 'label', label: 'Step', required: true, minLength: 2, maxLength: 150 }, { kind: 'switch', name: 'required', label: 'Required', default: true }] };
const templateFields = (create: boolean): FieldDef[] => [
  { kind: 'text', name: 'name', label: 'Name', required: create, minLength: 3, maxLength: 100 },
  ...(create ? [{ kind: 'select', name: 'category', label: 'Category', required: true, options: opts(CATEGORIES) } as FieldDef] : []),
  { kind: 'textarea', name: 'description', label: 'Description', maxLength: 2000 },
  checklistLines,
  { kind: 'select', name: 'defaultPriority', label: 'Default priority', options: opts(PRIORITIES) },
  { kind: 'integer', name: 'estimatedMinutes', label: 'Estimated minutes', min: 1, max: 1440 },
  { kind: 'switch', name: 'requiresVerification', label: 'A supervisor verifies it', default: true },
  { kind: 'switch', name: 'evidenceRequired', label: 'A photo is required' },
];

const taskFields: FieldDef[] = [
  { kind: 'lookup', name: 'templateId', label: 'From a template (optional)', source: templateSource },
  { kind: 'text', name: 'title', label: 'Title (needed if no template)', minLength: 3, maxLength: 150 },
  { kind: 'select', name: 'category', label: 'Category (needed if no template)', options: opts(CATEGORIES) },
  { kind: 'textarea', name: 'description', label: 'Details', maxLength: 2000 },
  { kind: 'select', name: 'priority', label: 'Priority', options: opts(PRIORITIES) },
  { kind: 'lookup', name: 'locationId', label: 'Where', source: locationSource },
  { kind: 'lookup', name: 'assigneeStaffId', label: 'Assign to a person', source: staffSource, help: 'Choose a person OR a department, not both.' },
  { kind: 'lookup', name: 'assigneeDepartmentId', label: 'Or a department pool', source: departmentSource },
  { kind: 'datetime', name: 'dueAt', label: 'Due (YYYY-MM-DD HH:MM)', required: true },
];

const scheduleFields: FieldDef[] = [
  { kind: 'lookup', name: 'templateId', label: 'From a template (optional)', source: templateSource },
  { kind: 'text', name: 'title', label: 'Title (needed if no template)', minLength: 3, maxLength: 150 },
  { kind: 'select', name: 'category', label: 'Category (needed if no template)', options: opts(CATEGORIES) },
  { kind: 'select', name: 'priority', label: 'Priority', options: opts(PRIORITIES) },
  { kind: 'lookup', name: 'locationId', label: 'Where', source: locationSource },
  { kind: 'lookup', name: 'assigneeStaffId', label: 'Assign to a person', source: staffSource, help: 'Choose a person OR a department.' },
  { kind: 'lookup', name: 'assigneeDepartmentId', label: 'Or a department pool', source: departmentSource },
  { kind: 'select', name: 'recurrence.freq', label: 'Repeats', required: true, options: opts(['daily', 'weekly', 'monthly']) },
  { kind: 'integer', name: 'recurrence.interval', label: 'Every (1 to 12)', min: 1, max: 12, default: 1 },
  { kind: 'multiselect', name: 'recurrence.weekdays', label: 'On', options: weekdayOptions, showWhen: (v) => v['recurrence.freq'] === 'weekly' },
  { kind: 'integer', name: 'recurrence.dayOfMonth', label: 'Day of the month', min: 1, max: 31, showWhen: (v) => v['recurrence.freq'] === 'monthly' },
  { kind: 'time', name: 'recurrence.timeOfDay', label: 'Due time (HH:MM)', required: true },
  { kind: 'date', name: 'startDate', label: 'Starts (YYYY-MM-DD)', required: true, default: 'today' },
  { kind: 'date', name: 'endDate', label: 'Ends (YYYY-MM-DD)' },
  { kind: 'switch', name: 'skipNonWorkingDays', label: 'Skip holidays and weekly offs' },
  { kind: 'switch', name: 'requiresVerification', label: 'A supervisor verifies it', default: true },
  { kind: 'switch', name: 'evidenceRequired', label: 'A photo is required' },
];

const taskRow = { title: (r: any) => r?.title ?? 'Task', subtitle: (r: any) => `${humanize(r?.category ?? '')} · due ${formatDate(r?.dueAt)}`, meta: (r: any) => (r?.priority && r.priority !== 'normal' ? `${humanize(r.priority)} priority` : undefined), badge: (r: any) => badge(r?.status) };

export const tasks: ModuleDef = {
  key: 'tasks', title: 'Tasks', icon: 'checkbox-outline', blurb: 'Daily work, checklists and problem reports.', featured: true,
  screens: [
    { kind: 'custom', id: 'my-tasks', title: 'My tasks', icon: 'person-outline', blurb: 'What you need to do today', permission: 'tasks.execute', component: MyTasksScreen },
    { kind: 'custom', id: 'task', title: 'Task', hidden: true, permission: 'tasks.execute', component: TaskScreen },
    { kind: 'custom', id: 'report', title: 'Report a problem', icon: 'alert-circle-outline', blurb: 'Spills, breakages, hygiene issues', permission: 'tasks.report', component: ReportProblemScreen },
    {
      kind: 'resource', id: 'all', title: 'All tasks', icon: 'list-outline', permission: 'tasks.read',
      list: { path: '/tasks', searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['open', 'in_progress', 'paused', 'completed', 'verified', 'cancelled']) }, { kind: 'select', name: 'priority', label: 'Priority', options: opts(PRIORITIES) }, { kind: 'select', name: 'category', label: 'Category', options: opts(CATEGORIES) }, { kind: 'lookup', name: 'assigneeStaffId', label: 'Assigned to', source: staffSource }], row: taskRow },
      create: { path: '/tasks', permission: 'tasks.create', label: 'New task', form: { title: 'New task', fields: taskFields } },
      detail: {
        path: (id) => `/tasks/${id}`, select: (d) => ({ ...(d?.task ?? d), events: d?.events ?? [], evidence: d?.evidence ?? [] }), title: (d) => d?.title ?? 'Task', subtitle: (d) => humanize(d?.category ?? ''), badge: (d) => badge(d?.status),
        sections: [
          { fields: [{ label: 'Details', value: (d) => d?.description }, { label: 'Priority', value: (d) => humanize(d?.priority ?? '') }, { label: 'Due', value: (d) => d?.dueAt, format: 'datetime' }, { label: 'Started', value: (d) => d?.startedAt, format: 'datetime' }, { label: 'Completed', value: (d) => d?.completedAt, format: 'datetime' }, { label: 'Notes', value: (d) => d?.completionNotes }, { label: 'Verification', value: (d) => (d?.verificationResult ? `${humanize(d.verificationResult)}${d.verificationNotes ? `: ${d.verificationNotes}` : ''}` : undefined) }] },
          { title: 'Checklist', fields: [{ label: 'Steps', format: 'list', value: (d) => (d?.checklist ?? []).map((c: any) => `${c?.done ? '✓' : '○'} ${c?.label}`) }] },
          { title: 'Evidence', fields: [{ label: 'Files', format: 'list', value: (d) => (d?.evidence ?? []).map((e: any) => e?.originalName ?? 'File') }] },
        ],
        actions: [
          { key: 'assign', label: 'Assign', method: 'POST', path: (d) => `/tasks/${idOf(d)}/assign`, permission: 'tasks.assign', tone: 'secondary', when: (d) => ['open', 'paused'].includes(d?.status), form: { title: 'Assign task', fields: [{ kind: 'lookup', name: 'assigneeStaffId', label: 'Person', source: staffSource, help: 'Choose a person OR a department.' }, { kind: 'lookup', name: 'assigneeDepartmentId', label: 'Department pool', source: departmentSource }, { kind: 'textarea', name: 'note', label: 'Note', minLength: 3, maxLength: 1000 }] } },
          { key: 'pass', label: 'Verify: passed', method: 'POST', path: (d) => `/tasks/${idOf(d)}/verify`, permission: 'tasks.verify', when: (d) => d?.status === 'completed', form: { title: 'Verify task', fields: [{ kind: 'textarea', name: 'notes', label: 'Notes (optional)', maxLength: 1000 }], toBody: (b) => ({ result: 'pass', ...b }) } },
          { key: 'fail', label: 'Verify: send back', method: 'POST', path: (d) => `/tasks/${idOf(d)}/verify`, permission: 'tasks.verify', tone: 'danger', when: (d) => d?.status === 'completed', form: { title: 'Send back', submitLabel: 'Send back', fields: [{ kind: 'textarea', name: 'notes', label: 'What needs fixing', required: true, minLength: 3, maxLength: 1000 }], toBody: (b) => ({ result: 'fail', ...b }) } },
          { key: 'cancel', label: 'Cancel task', method: 'POST', path: (d) => `/tasks/${idOf(d)}/cancel`, permission: 'tasks.assign', tone: 'danger', when: (d) => ['open', 'in_progress', 'paused'].includes(d?.status), form: { title: 'Cancel task', submitLabel: 'Cancel task', fields: [{ kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 3, maxLength: 1000 }] } },
        ] as ActionDef[],
      },
    },
    {
      kind: 'resource', id: 'overdue', title: 'Overdue', icon: 'alarm-outline', permission: 'tasks.read',
      list: { path: '/tasks/overdue', row: taskRow },
    },
    {
      kind: 'resource', id: 'templates', title: 'Task templates', icon: 'copy-outline', permission: 'tasks.templates.read',
      list: { path: '/task-templates', searchable: true, filters: [{ kind: 'select', name: 'category', label: 'Category', options: opts(CATEGORIES) }, { kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'archived']) }], row: { title: (r) => r?.name ?? 'Template', subtitle: (r) => humanize(r?.category ?? ''), meta: (r) => `${(r?.checklist ?? []).length} steps`, badge: (r) => badge(r?.status) } },
      create: { path: '/task-templates', permission: 'tasks.templates.manage', form: { title: 'New template', fields: templateFields(true) } },
      detail: { path: (id) => `/task-templates/${id}`, fromList: true, select: (d) => d?.template ?? d, title: (d) => d?.name ?? 'Template', subtitle: (d) => humanize(d?.category ?? ''), badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Description', value: (d) => d?.description }, { label: 'Default priority', value: (d) => humanize(d?.defaultPriority ?? '') }, { label: 'Estimated minutes', value: (d) => d?.estimatedMinutes }, { label: 'Verified by supervisor', value: (d) => d?.requiresVerification, format: 'bool' }, { label: 'Photo required', value: (d) => d?.evidenceRequired, format: 'bool' }] }, { title: 'Checklist', fields: [{ label: 'Steps', format: 'list', value: (d) => (d?.checklist ?? []).map((c: any) => `${c?.label}${c?.required === false ? ' (optional)' : ''}`) }] }],
        edit: { permission: 'tasks.templates.manage', path: (d) => `/task-templates/${idOf(d)}`, form: { title: 'Edit template', fields: templateFields(false), initial: (d) => ({ ...d, checklist: (d?.checklist ?? []).map((c: any) => ({ label: c?.label, required: c?.required !== false })) }) } },
        actions: [{ key: 'delete', label: 'Archive template', method: 'DELETE', path: (d) => `/task-templates/${idOf(d)}`, permission: 'tasks.templates.manage', tone: 'danger', confirm: 'Archive this template?', after: 'back' }] },
    },
    {
      kind: 'resource', id: 'schedules', title: 'Recurring tasks', icon: 'repeat-outline', permission: 'tasks.templates.read',
      list: { path: '/task-schedules', filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'paused', 'ended']) }], row: { title: (r) => r?.title ?? r?.name ?? 'Schedule', subtitle: (r) => `${humanize(r?.recurrence?.freq ?? '')} at ${r?.recurrence?.timeOfDay ?? ''}`, badge: (r) => badge(r?.status) } },
      create: { path: '/task-schedules', permission: 'tasks.templates.manage', form: { title: 'New recurring task', toBody: scheduleToBody, fields: scheduleFields } },
      detail: { path: (id) => `/task-schedules/${id}`, fromList: true, select: (d) => d?.schedule ?? d, title: (d) => d?.title ?? 'Schedule', subtitle: (d) => `${humanize(d?.recurrence?.freq ?? '')} at ${d?.recurrence?.timeOfDay ?? ''}`, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Starts', value: (d) => d?.startDate, format: 'date' }, { label: 'Ends', value: (d) => d?.endDate, format: 'date' }, { label: 'Next due', value: (d) => d?.nextRunAt, format: 'datetime' }] }],
        actions: [
          { key: 'pause', label: 'Pause', method: 'POST', path: (d) => `/task-schedules/${idOf(d)}/pause`, permission: 'tasks.templates.manage', tone: 'secondary', when: (d) => d?.status === 'active' },
          { key: 'resume', label: 'Resume', method: 'POST', path: (d) => `/task-schedules/${idOf(d)}/resume`, permission: 'tasks.templates.manage', when: (d) => d?.status === 'paused' },
          { key: 'end', label: 'End schedule', method: 'POST', path: (d) => `/task-schedules/${idOf(d)}/end`, permission: 'tasks.templates.manage', tone: 'danger', when: (d) => d?.status !== 'ended', confirm: 'End this recurring task? No more tasks will be created.' },
        ] },
    },
  ],
};
