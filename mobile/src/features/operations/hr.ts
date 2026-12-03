import type { ActionDef, FieldDef, ModuleDef } from '../../engine/types';
import { opts } from '../../engine/types';
import { formatDate, humanize, statusTone } from '../../lib/format';
import { staffSource } from '../../lib/sources';
import { MyAttendanceScreen, minutesText, timeOf } from './checkin';

const badge = (s: any) => (s ? { text: humanize(String(s)), tone: statusTone(s) } : undefined);
const idOf = (d: any) => d?._id ?? d?.id;
const halfDaysText = (n: any) => (typeof n === 'number' ? `${n / 2} day${n === 2 ? '' : 's'}` : '—');
const CODE = { pattern: '^[A-Za-z0-9_-]{2,20}$', patternMessage: 'Letters, digits, - and _ (2 to 20)', maxLength: 20 };
const shiftSource = { path: '/shifts', label: (r: any) => (r?.name ? `${r.name} (${r.startTime}–${r.endTime})` : 'Shift'), searchParam: false as const };
const leaveTypeSource = { path: '/leave-types', label: (r: any) => r?.name ?? 'Leave type', searchParam: false as const };
const ATT_STATUS = ['present', 'late', 'half_day', 'absent', 'on_leave'];

const shiftFields = (create: boolean): FieldDef[] => [
  { kind: 'text', name: 'name', label: 'Name', required: create, minLength: 2, maxLength: 60 },
  ...(create ? [{ kind: 'text', name: 'code', label: 'Code', required: true, ...CODE } as FieldDef] : []),
  { kind: 'time', name: 'startTime', label: 'Starts (HH:MM)', required: create }, { kind: 'time', name: 'endTime', label: 'Ends (HH:MM)', required: create },
  { kind: 'integer', name: 'breakMinutes', label: 'Break (minutes)', min: 0, max: 240 },
];
const leaveTypeFields = (create: boolean): FieldDef[] => [
  ...(create ? [{ kind: 'text', name: 'code', label: 'Code', required: true, ...CODE } as FieldDef] : []),
  { kind: 'text', name: 'name', label: 'Name', required: create, minLength: 2, maxLength: 60 },
  { kind: 'switch', name: 'paid', label: 'Paid leave', default: true },
  { kind: 'number', name: 'annualAllowanceDays', label: 'Days per year (blank = unlimited)', min: 0, max: 366, help: 'Whole or half days, e.g. 12 or 7.5' },
  { kind: 'switch', name: 'halfDayAllowed', label: 'Half days allowed' },
];

const rosterRow = { title: (r: any) => formatDate(r?.workDate ?? r?.date), subtitle: (r: any) => r?.shiftName ?? r?.shift?.name, meta: (r: any) => r?.staffName, badge: (r: any) => badge(r?.status) };

export const hr: ModuleDef = {
  key: 'hr', title: 'HR & attendance', icon: 'time-outline', blurb: 'Check in, shifts, rosters and leave.', featured: true,
  screens: [
    { kind: 'custom', id: 'checkin', title: 'Check in / out', icon: 'finger-print-outline', blurb: 'Record your own attendance', permission: 'hr.attendance.mark', component: MyAttendanceScreen },
    {
      kind: 'resource', id: 'leave-mine', title: 'My leave', icon: 'airplane-outline', permission: 'hr.leave.request',
      list: { path: '/leave-requests/mine', unpaged: true, emptyText: 'You have not requested any leave', row: { title: (r) => `${formatDate(r?.startDate)} to ${formatDate(r?.endDate)}`, subtitle: (r) => halfDaysText(r?.halfDays), meta: (r) => r?.reason, badge: (r) => badge(r?.status) } },
      create: { path: '/leave-requests', permission: 'hr.leave.request', label: 'Apply', form: { title: 'Apply for leave', fields: [{ kind: 'lookup', name: 'leaveTypeId', label: 'Leave type', required: true, source: leaveTypeSource }, { kind: 'date', name: 'startDate', label: 'From (YYYY-MM-DD)', required: true }, { kind: 'date', name: 'endDate', label: 'To (YYYY-MM-DD)', required: true }, { kind: 'select', name: 'halfDay', label: 'Half day', default: 'none', options: [{ value: 'none', label: 'Full day(s)' }, { value: 'first', label: 'First half' }, { value: 'second', label: 'Second half' }] }, { kind: 'textarea', name: 'reason', label: 'Reason', maxLength: 500 }] } },
      detail: { path: (id) => `/leave-requests/${id}`, fromList: true, title: (d) => `${formatDate(d?.startDate)} to ${formatDate(d?.endDate)}`, subtitle: (d) => halfDaysText(d?.halfDays), badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Reason', value: (d) => d?.reason }, { label: 'Decision note', value: (d) => d?.decisionNote }, { label: 'Decided', value: (d) => d?.decidedAt, format: 'datetime' }] }],
        actions: [{ key: 'cancel', label: 'Cancel request', method: 'POST', path: (d) => `/leave-requests/${idOf(d)}/cancel`, permission: 'hr.leave.request', tone: 'danger', when: (d) => ['pending', 'approved'].includes(d?.status), confirm: 'Cancel this leave request?' }] },
    },
    {
      kind: 'report', id: 'leave-balance', title: 'Leave balance', icon: 'pie-chart-outline', permission: 'hr.leave.request', path: '/leave-balances', manual: false,
      params: [{ kind: 'integer', name: 'year', label: 'Year', min: 2020, max: 2100 }],
      summary: (d) => [{ label: 'Year', value: d?.year, format: 'text' }],
      tables: [{ title: 'Balances', rows: (d) => d?.balances ?? [], columns: [{ label: 'Leave', value: (r) => r?.name }, { label: 'Remaining', value: (r) => (r?.remainingHalfDays === null ? 'No limit' : halfDaysText(r?.remainingHalfDays)) }, { label: 'Used', value: (r) => halfDaysText(r?.usedHalfDays) }] }],
    },
    {
      kind: 'resource', id: 'leave-approvals', title: 'Leave approvals', icon: 'checkmark-done-outline', permission: 'hr.leave.read',
      list: { path: '/leave-requests', filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['pending', 'approved', 'rejected', 'cancelled']) }, { kind: 'lookup', name: 'staffId', label: 'Staff member', source: staffSource }], row: { title: (r) => r?.staffName ?? `${formatDate(r?.startDate)} to ${formatDate(r?.endDate)}`, subtitle: (r) => `${formatDate(r?.startDate)} to ${formatDate(r?.endDate)} · ${halfDaysText(r?.halfDays)}`, meta: (r) => r?.reason, badge: (r) => badge(r?.status) } },
      detail: { path: (id) => `/leave-requests/${id}`, fromList: true, title: (d) => `${formatDate(d?.startDate)} to ${formatDate(d?.endDate)}`, subtitle: (d) => halfDaysText(d?.halfDays), badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Reason', value: (d) => d?.reason }, { label: 'Decision note', value: (d) => d?.decisionNote }] }],
        actions: [
          { key: 'approve', label: 'Approve', method: 'POST', path: (d) => `/leave-requests/${idOf(d)}/approve`, permission: 'hr.leave.approve', when: (d) => d?.status === 'pending', form: { title: 'Approve leave', fields: [{ kind: 'textarea', name: 'note', label: 'Note (optional)', minLength: 3, maxLength: 300 }] } },
          { key: 'reject', label: 'Reject', method: 'POST', path: (d) => `/leave-requests/${idOf(d)}/reject`, permission: 'hr.leave.approve', tone: 'danger', when: (d) => d?.status === 'pending', form: { title: 'Reject leave', submitLabel: 'Reject', fields: [{ kind: 'textarea', name: 'note', label: 'Reason (optional)', minLength: 3, maxLength: 300 }] } },
          { key: 'cancel', label: 'Cancel', method: 'POST', path: (d) => `/leave-requests/${idOf(d)}/cancel`, permission: 'hr.leave.manage', tone: 'secondary', when: (d) => ['pending', 'approved'].includes(d?.status), confirm: 'Cancel this leave request?' },
        ] as ActionDef[] },
    },
    {
      kind: 'resource', id: 'leave-types', title: 'Leave types', icon: 'list-outline', permission: 'hr.leave.read',
      list: { path: '/leave-types', unpaged: true, row: { title: (r) => r?.name ?? 'Leave type', subtitle: (r) => (r?.annualAllowanceDays === null || r?.annualAllowanceDays === undefined ? 'No yearly limit' : `${r.annualAllowanceDays} days a year`), meta: (r) => `${r?.paid === false ? 'Unpaid' : 'Paid'}${r?.halfDayAllowed ? ' · half days' : ''}` } },
      create: { path: '/leave-types', permission: 'hr.leave.manage', form: { title: 'New leave type', fields: leaveTypeFields(true) } },
      detail: { path: (id) => `/leave-types/${id}`, fromList: true, select: (d) => d?.leaveType ?? d, title: (d) => d?.name ?? 'Leave type', subtitle: (d) => d?.code,
        sections: [{ fields: [{ label: 'Paid', value: (d) => d?.paid, format: 'bool' }, { label: 'Days per year', value: (d) => d?.annualAllowanceDays }, { label: 'Half days', value: (d) => d?.halfDayAllowed, format: 'bool' }] }],
        edit: { permission: 'hr.leave.manage', path: (d) => `/leave-types/${idOf(d)}`, form: { title: 'Edit leave type', fields: leaveTypeFields(false), initial: (d) => d } },
        actions: [{ key: 'delete', label: 'Remove', method: 'DELETE', path: (d) => `/leave-types/${idOf(d)}`, permission: 'hr.leave.manage', tone: 'danger', confirm: 'Remove this leave type?', after: 'back' }] },
    },
    {
      kind: 'resource', id: 'shifts', title: 'Shifts', icon: 'sunny-outline', permission: 'hr.shifts.read',
      list: { path: '/shifts', unpaged: true, row: { title: (r) => r?.name ?? 'Shift', subtitle: (r) => `${r?.startTime ?? ''} – ${r?.endTime ?? ''}`, meta: (r) => r?.code } },
      create: { path: '/shifts', permission: 'hr.shifts.manage', form: { title: 'New shift', fields: shiftFields(true) } },
      detail: { path: (id) => `/shifts/${id}`, fromList: true, select: (d) => d?.shift ?? d, title: (d) => d?.name ?? 'Shift', subtitle: (d) => d?.code,
        sections: [{ fields: [{ label: 'Starts', value: (d) => d?.startTime }, { label: 'Ends', value: (d) => d?.endTime }, { label: 'Break (minutes)', value: (d) => d?.breakMinutes }] }],
        edit: { permission: 'hr.shifts.manage', path: (d) => `/shifts/${idOf(d)}`, form: { title: 'Edit shift', fields: shiftFields(false), initial: (d) => d } },
        actions: [{ key: 'delete', label: 'Remove', method: 'DELETE', path: (d) => `/shifts/${idOf(d)}`, permission: 'hr.shifts.manage', tone: 'danger', confirm: 'Remove this shift?', after: 'back' }] },
    },
    {
      kind: 'resource', id: 'rosters-mine', title: 'My duty roster', icon: 'calendar-outline', permission: 'hr.attendance.mark',
      list: { path: '/duty-rosters/mine', unpaged: true, emptyText: 'Nothing scheduled', row: rosterRow },
    },
    {
      kind: 'resource', id: 'rosters', title: 'Duty rosters', icon: 'calendar-number-outline', permission: 'hr.rosters.read',
      list: { path: '/duty-rosters', filters: [{ kind: 'lookup', name: 'staffId', label: 'Staff member', source: staffSource }, { kind: 'lookup', name: 'shiftId', label: 'Shift', source: shiftSource }, { kind: 'date', name: 'from', label: 'From' }, { kind: 'date', name: 'to', label: 'To' }, { kind: 'select', name: 'status', label: 'Status', options: opts(['scheduled', 'covered', 'cancelled']) }], row: rosterRow },
      create: { path: '/duty-rosters', permission: 'hr.rosters.manage', label: 'Schedule', form: { title: 'Schedule duty', fields: [{ kind: 'lookupMulti', name: 'staffIds', label: 'Staff', required: true, source: staffSource }, { kind: 'lookup', name: 'shiftId', label: 'Shift', required: true, source: shiftSource }, { kind: 'date', name: 'from', label: 'From', required: true }, { kind: 'date', name: 'to', label: 'To (up to 92 days)', required: true }, { kind: 'switch', name: 'skipNonWorkingDays', label: 'Skip holidays and weekly offs', default: true }] } },
      detail: { path: (id) => `/duty-rosters/${id}`, fromList: true, select: (d) => d?.roster ?? d, title: (d) => formatDate(d?.workDate ?? d?.date), badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Shift', value: (d) => d?.shiftName ?? d?.shift?.name }, { label: 'Status', value: (d) => humanize(d?.status ?? '') }] }],
        actions: [
          { key: 'substitute', label: 'Assign a substitute', method: 'POST', path: (d) => `/duty-rosters/${idOf(d)}/substitute`, permission: 'hr.rosters.manage', tone: 'secondary', when: (d) => d?.status === 'scheduled', form: { title: 'Substitute', fields: [{ kind: 'lookup', name: 'substituteStaffId', label: 'Substitute', required: true, source: staffSource }, { kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 3, maxLength: 300 }] } },
          { key: 'cancel', label: 'Cancel duty', method: 'DELETE', path: (d) => `/duty-rosters/${idOf(d)}`, permission: 'hr.rosters.manage', tone: 'danger', when: (d) => d?.status === 'scheduled', confirm: 'Cancel this duty?', after: 'back' },
        ] },
    },
    {
      kind: 'resource', id: 'staff-attendance', title: 'Staff attendance', icon: 'people-outline', permission: 'hr.attendance.read',
      list: { path: '/staff-attendance', filters: [{ kind: 'lookup', name: 'staffId', label: 'Staff member', source: staffSource }, { kind: 'date', name: 'from', label: 'From' }, { kind: 'date', name: 'to', label: 'To' }, { kind: 'select', name: 'status', label: 'Status', options: opts(ATT_STATUS) }], row: { title: (r) => r?.staffName ?? formatDate(r?.workDate), subtitle: (r) => `${formatDate(r?.workDate)} · ${timeOf(r?.checkInAt)} to ${timeOf(r?.checkOutAt)}`, meta: (r) => (r?.lateMinutes ? `Late ${r.lateMinutes} min` : undefined), badge: (r) => badge(r?.status) } },
      detail: { path: (id) => `/staff-attendance/${id}`, fromList: true, title: (d) => formatDate(d?.workDate), badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'In', value: (d) => timeOf(d?.checkInAt) }, { label: 'Out', value: (d) => timeOf(d?.checkOutAt) }, { label: 'Worked', value: (d) => minutesText(d?.workedMinutes) }, { label: 'Late (minutes)', value: (d) => d?.lateMinutes }] }],
        actions: [{ key: 'correct', label: 'Correct record', method: 'POST', path: (d) => `/staff-attendance/${idOf(d)}/corrections`, permission: 'hr.attendance.correct', tone: 'secondary', form: { title: 'Correct attendance', fields: [{ kind: 'datetime', name: 'checkInAt', label: 'Check-in (YYYY-MM-DD HH:MM)' }, { kind: 'datetime', name: 'checkOutAt', label: 'Check-out (YYYY-MM-DD HH:MM)' }, { kind: 'select', name: 'status', label: 'Status', options: opts(ATT_STATUS) }, { kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 5, maxLength: 300 }] } }] },
    },
    {
      kind: 'report', id: 'attendance-summary', title: 'Monthly attendance summary', icon: 'bar-chart-outline', permission: 'hr.attendance.read', path: '/staff-attendance/summary',
      params: [{ kind: 'text', name: 'month', label: 'Month (YYYY-MM)', required: true, pattern: '^\\d{4}-(0[1-9]|1[0-2])$', patternMessage: 'Use YYYY-MM, e.g. 2026-04' }],
      tables: [{ title: 'Staff', rows: (d) => d?.staff ?? [], columns: [{ label: 'Name', value: (r) => r?.name ?? r?.employeeCode }, { label: 'Present', value: (r) => r?.presentDays, format: 'number' }, { label: 'Late', value: (r) => r?.lateDays, format: 'number' }, { label: 'Absent', value: (r) => r?.absentDays, format: 'number' }, { label: 'On leave', value: (r) => r?.leaveDays, format: 'number' }] }],
    },
  ],
};
