import type { Ctx, ModuleDef, ResourceScreen, ReportDef, ScreenDef } from '../../engine/types';
import { formatDate, formatTime, humanize, statusTone } from '../../lib/format';
import { dayName } from './payloads';
import { CertificatesScreen, ChildHubScreen, ChildrenScreen, FeesScreen, HomeworkScreen, MeetingsScreen, StudentHomeScreen } from './screens';

export type Scope = 'parent' | 'student';
const ACCESS = { parent: 'portal.parent.access', student: 'portal.student.access' } as const;
export const base = (scope: Scope, ctx: Ctx): string => (scope === 'parent' ? `/portal/parent/children/${ctx.params.childId}` : '/portal/student');

const pct = (v: any) => (typeof v === 'number' ? `${v}%` : '—');

function attendance(scope: Scope): ReportDef {
  return {
    kind: 'report', id: 'attendance', title: 'Attendance', icon: 'calendar-outline', permission: ACCESS[scope], hidden: true, manual: false,
    path: (ctx) => `${base(scope, ctx)}/attendance`,
    params: [{ kind: 'date', name: 'from', label: 'From' }, { kind: 'date', name: 'to', label: 'To' }],
    note: 'Shows this month by default. Only attendance the school has submitted is counted.',
    summary: (d) => [
      { label: 'Attendance', value: pct(d?.summary?.percentage) }, { label: 'Present', value: d?.summary?.present ?? 0, format: 'number' }, { label: 'Late', value: d?.summary?.late ?? 0, format: 'number' },
      { label: 'Absent', value: d?.summary?.absent ?? 0, format: 'number' }, { label: 'On leave / excused', value: (d?.summary?.onLeave ?? 0) + (d?.summary?.excused ?? 0), format: 'number' },
    ],
    tables: [{ title: 'By month', rows: (d) => d?.months ?? [], columns: [{ label: 'Month', value: (r) => r?.month }, { label: 'Present', value: (r) => r?.present, format: 'number' }, { label: 'Late', value: (r) => r?.late, format: 'number' }, { label: 'Absent', value: (r) => r?.absent, format: 'number' }, { label: 'Attendance', value: (r) => pct(r?.percentage) }] }],
  };
}

function results(scope: Scope): ResourceScreen {
  return {
    kind: 'resource', id: 'results', title: 'Results', icon: 'ribbon-outline', permission: ACCESS[scope], hidden: true,
    list: {
      path: (ctx) => `${base(scope, ctx)}/results`, unpaged: true, emptyText: 'No results have been published yet.',
      select: (rows) => (Array.isArray(rows) ? rows : []).map((r: any) => ({ ...r, id: r?.examId })),
      row: { title: (r) => r?.examName ?? 'Exam', subtitle: (r) => (r?.percentage !== undefined && r?.percentage !== null ? `${r.percentage}%${r?.grade ? ` · Grade ${r.grade}` : ''}` : undefined), meta: (r) => (r?.publishedAt ? `Published ${formatDate(r.publishedAt)}` : undefined), badge: (r) => (r?.resultStatus ? { text: humanize(r.resultStatus), tone: statusTone(r.resultStatus) } : undefined) },
    },
    detail: {
      path: (id, ctx) => `${base(scope, ctx)}/report-cards/${id}`, select: (d) => d,
      title: (d) => d?.exam?.name ?? 'Report card', subtitle: (d) => d?.student?.name, badge: (d) => (d?.result?.resultStatus ? { text: humanize(d.result.resultStatus), tone: statusTone(d.result.resultStatus) } : undefined),
      sections: [
        { title: 'Result', fields: [{ label: 'Total', value: (d) => (d?.result ? `${d.result.totalObtained ?? '—'} / ${d.result.totalMax ?? '—'}` : undefined) }, { label: 'Percentage', value: (d) => (d?.result?.percentage !== undefined ? `${d.result.percentage}%` : undefined) }, { label: 'Grade', value: (d) => d?.result?.grade }] },
        { title: 'Subjects', fields: [{ label: 'Marks', format: 'list', value: (d) => (d?.result?.subjects ?? []).map((s: any) => `${s?.subject ?? 'Subject'}: ${s?.marks ?? '—'}/${s?.maxMarks ?? '—'}${s?.grade ? ` (${s.grade})` : ''}${s?.passed === false ? ' · not passed' : ''}`) }] },
        { title: 'Remarks', fields: [{ label: 'Class teacher', value: (d) => d?.result?.teacherRemark }, { label: 'Principal', value: (d) => d?.result?.principalRemark }] },
      ],
      pdf: [{ label: 'Download report card (PDF)', path: (d, ctx) => `${base(scope, ctx)}/report-cards/${d?.exam?._id ?? d?.exam?.id}/pdf`, filename: (d) => `report-card-${d?.exam?.name ?? 'exam'}` }],
    },
  };
}

function timetable(scope: Scope): ReportDef {
  return {
    kind: 'report', id: 'timetable', title: 'Timetable', icon: 'time-outline', permission: ACCESS[scope], hidden: true, manual: false,
    path: (ctx) => `${base(scope, ctx)}/timetable`,
    note: 'The published timetable of the current class section.',
    tables: [{ title: 'Periods', rows: (d) => d?.entries ?? [], columns: [{ label: 'Day', value: (r) => dayName(r?.dayOfWeek) }, { label: 'Period', value: (r) => r?.period?.name }, { label: 'Time', value: (r) => (r?.period?.startTime ? `${r.period.startTime}–${r.period.endTime ?? ''}` : undefined) }, { label: 'Subject', value: (r) => r?.subject }, { label: 'Teacher', value: (r) => r?.teacher }] }],
  };
}

function transport(scope: Scope): ReportDef {
  const leg = (l: any) => (l ? `${l.routeName ?? 'Route'}${l.stopName ? ` · ${l.stopName}` : ''}${l.startTime ? ` · ${l.startTime}` : ''}` : '—');
  return {
    kind: 'report', id: 'transport', title: 'School bus', icon: 'bus-outline', permission: ACCESS[scope], hidden: true, manual: false,
    path: (ctx) => `${base(scope, ctx)}/transport`,
    summary: (d) => (d?.assigned === false ? [{ label: 'Bus service', value: 'Not assigned' }] : [{ label: 'Morning pickup', value: leg(d?.pickup) }, { label: 'Afternoon drop', value: leg(d?.drop) }]),
    tables: [{ title: "Today's journeys", rows: (d) => d?.today ?? [], columns: [{ label: 'Trip', value: (r) => humanize(r?.direction ?? '') }, { label: 'Child', value: (r) => humanize(r?.childStatus ?? ''), format: 'status' }, { label: 'Bus', value: (r) => humanize(r?.tripStatus ?? ''), format: 'status' }, { label: 'Boarded', value: (r) => (r?.boardedAt ? formatTime(r.boardedAt) : undefined) }, { label: 'Dropped', value: (r) => (r?.droppedAt ? formatTime(r.droppedAt) : undefined) }, { label: 'Handed over', value: (r) => (r?.handedOverAt ? formatTime(r.handedOverAt) : undefined) }] }],
  };
}

function library(scope: Scope): ReportDef {
  return {
    kind: 'report', id: 'library', title: 'Library', icon: 'book-outline', permission: ACCESS[scope], hidden: true, manual: false,
    path: (ctx) => `${base(scope, ctx)}/library`,
    summary: (d) => [{ label: 'Books borrowed', value: (d?.borrowed ?? []).length, format: 'number' }, { label: 'Pending fines', value: d?.pendingFinesMinor ?? 0, format: 'money' }],
    tables: [
      { title: 'Borrowed books', rows: (d) => d?.borrowed ?? [], columns: [{ label: 'Title', value: (r) => r?.title }, { label: 'Due', value: (r) => r?.dueAt, format: 'date' }, { label: 'Status', value: (r) => r?.status, format: 'status' }] },
      { title: 'Fines', rows: (d) => d?.pendingFines ?? [], columns: [{ label: 'Reason', value: (r) => r?.reason }, { label: 'Amount', value: (r) => r?.amountMinor, format: 'money' }] },
    ],
  };
}

const pickup: ReportDef = {
  kind: 'report', id: 'pickup', title: 'Authorised pick-up people', icon: 'people-outline', permission: ACCESS.parent, hidden: true, manual: false,
  path: (ctx) => `${base('parent', ctx)}/pickup-authorizations`,
  note: 'People the school allows to collect your child. To change this list, please contact the school office.',
  tables: [{ title: 'Authorised people', rows: (d) => d?.pickupAuthorizations ?? [], columns: [{ label: 'Name', value: (r) => r?.name }, { label: 'Relationship', value: (r) => r?.relationship }, { label: 'Phone', value: (r) => r?.phone }, { label: 'Valid until', value: (r) => r?.validTo, format: 'date' }] }],
};

const custom = (scope: Scope, id: string, title: string, icon: string, component: any, hidden = true): ScreenDef => ({ kind: 'custom', id, title, icon, permission: ACCESS[scope], hidden, component });

export const modules: ModuleDef[] = [
  {
    key: 'parentPortal', title: 'My children', icon: 'people-outline', blurb: "Your children's attendance, results, fees and more.", featured: true,
    screens: [
      custom('parent', 'children', 'My children', 'people-outline', ChildrenScreen, false),
      custom('parent', 'child', 'Child', 'person-outline', ChildHubScreen),
      attendance('parent'), results('parent'), timetable('parent'), transport('parent'), library('parent'), pickup,
      custom('parent', 'homework', 'Homework', 'document-text-outline', HomeworkScreen),
      custom('parent', 'fees', 'Fees', 'cash-outline', FeesScreen),
      custom('parent', 'certificates', 'Certificates', 'ribbon-outline', CertificatesScreen),
      custom('parent', 'meetings', 'Parent-teacher meetings', 'chatbubbles-outline', MeetingsScreen),
    ],
  },
  {
    key: 'studentPortal', title: 'My school', icon: 'school-outline', blurb: 'Your attendance, results, homework and timetable.', featured: true,
    screens: [
      custom('student', 'home', 'My school', 'school-outline', StudentHomeScreen, false),
      attendance('student'), results('student'), timetable('student'), transport('student'), library('student'),
      custom('student', 'homework', 'Homework', 'document-text-outline', HomeworkScreen),
      custom('student', 'fees', 'Fees', 'cash-outline', FeesScreen),
    ],
  },
];
