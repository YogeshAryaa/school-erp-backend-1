import type { FieldDef, ModuleDef } from '../../engine/types';
import { opts } from '../../engine/types';
import { formatDate, formatDateTime, guessTitle, humanize, statusTone } from '../../lib/format';
import { academicSessionSource, classSource, gradingSchemeSource, sectionSource, studentSource, subjectSource } from '../../lib/sources';
import { AttendanceSessionScreen, MarkAttendanceScreen, SessionsListScreen } from './attendance';
import { MarksEntryScreen, PapersScreen, ResultsScreen } from './exams';
import { SubmissionsScreen } from './homework';
import { MyTimetableScreen } from './timetable';

const badge = (s: any) => (s ? { text: humanize(String(s)), tone: statusTone(s) } : undefined);
const EXAM_TYPES = ['unit_test', 'term', 'midterm', 'final', 'practical', 'other'];

// ------------------------------------------------------------------ attendance
const attendance: ModuleDef = {
  key: 'attendance', title: 'Attendance', icon: 'checkmark-done-outline', blurb: 'Mark and review class registers.', featured: true,
  screens: [
    { kind: 'custom', id: 'mark', title: 'Mark attendance', icon: 'create-outline', blurb: 'Open today\'s register for a class section', permission: 'attendance.mark', component: MarkAttendanceScreen },
    { kind: 'custom', id: 'sessions', title: 'Registers', icon: 'clipboard-outline', blurb: 'Past and pending registers', permission: 'attendance.read', component: SessionsListScreen },
    { kind: 'custom', id: 'session', title: 'Register', hidden: true, permission: 'attendance.read', component: AttendanceSessionScreen },
    {
      kind: 'report', id: 'report', title: 'Class attendance report', icon: 'stats-chart-outline', permission: 'attendance.read', path: '/attendance/reports',
      params: [{ kind: 'lookup', name: 'sectionId', label: 'Class section', required: true, source: sectionSource }, { kind: 'date', name: 'from', label: 'From', required: true, default: 'today' }, { kind: 'date', name: 'to', label: 'To', required: true, default: 'today' }],
      note: 'Only submitted or locked registers are counted. The range can be at most 366 days.',
      summary: (d) => [{ label: 'Registers counted', value: d?.sessions ?? 0, format: 'number' }, { label: 'Students', value: (d?.students ?? []).length, format: 'number' }],
      tables: [{ title: 'Students', rows: (d) => d?.students ?? [], columns: [{ label: 'Student', value: (r) => r?.name ?? '—' }, { label: 'Present', value: (r) => r?.present, format: 'number' }, { label: 'Late', value: (r) => r?.late, format: 'number' }, { label: 'Absent', value: (r) => r?.absent, format: 'number' }, { label: 'Attendance', value: (r) => (typeof r?.percentage === 'number' ? `${r.percentage}%` : '—') }] }],
    },
  ],
};

// ------------------------------------------------------------------ exams
const examFields = (create: boolean): FieldDef[] => [
  ...(create ? [{ kind: 'lookup', name: 'academicSessionId', label: 'Academic session', required: true, source: academicSessionSource } as FieldDef] : []),
  { kind: 'text', name: 'name', label: 'Exam name', required: true, maxLength: 80 },
  { kind: 'select', name: 'type', label: 'Type', required: create, options: opts(EXAM_TYPES) },
  { kind: 'lookupMulti', name: 'classIds', label: 'Classes', required: create, source: classSource },
  { kind: 'lookup', name: 'gradingSchemeId', label: 'Grading scheme', required: create, source: gradingSchemeSource },
  { kind: 'date', name: 'startDate', label: 'Starts', required: create },
  { kind: 'date', name: 'endDate', label: 'Ends', required: create },
];
const examinations: ModuleDef = {
  key: 'examinations', title: 'Exams & marks', icon: 'school-outline', blurb: 'Schedules, marks entry, review and results.', featured: true,
  screens: [
    { kind: 'custom', id: 'papers', title: 'Marks entry', icon: 'create-outline', blurb: 'Enter, submit and review marks by paper', anyPermission: ['marks.enter', 'marks.review'], component: PapersScreen },
    { kind: 'custom', id: 'marks', title: 'Paper marks', hidden: true, anyPermission: ['marks.enter', 'marks.review'], component: MarksEntryScreen },
    { kind: 'custom', id: 'results', title: 'Published results', icon: 'ribbon-outline', permission: 'results.read', component: ResultsScreen },
    {
      kind: 'resource', id: 'exams', title: 'Exams', icon: 'document-text-outline', permission: 'exams.read',
      list: { path: '/exams', searchable: false, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['draft', 'scheduled', 'publishing', 'results_published']) }, { kind: 'select', name: 'type', label: 'Type', options: opts(EXAM_TYPES) }], row: { title: (r) => r?.name ?? guessTitle(r), subtitle: (r) => `${humanize(r?.type ?? '')} · ${formatDate(r?.startDate)} – ${formatDate(r?.endDate)}`, badge: (r) => badge(r?.status) } },
      create: { path: '/exams', permission: 'exams.manage', form: { title: 'New exam', fields: examFields(true) } },
      detail: {
        path: (id) => `/exams/${id}`, select: (d) => d?.exam ?? d, title: (d) => d?.name ?? 'Exam', subtitle: (d) => humanize(d?.type ?? ''), badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Type', value: (d) => humanize(d?.type ?? '') }, { label: 'Starts', value: (d) => d?.startDate, format: 'date' }, { label: 'Ends', value: (d) => d?.endDate, format: 'date' }, { label: 'Status', value: (d) => d?.status, format: 'status' }, { label: 'Results published', value: (d) => d?.publishedAt, format: 'datetime' }] }],
        edit: { permission: 'exams.manage', path: (d) => `/exams/${d?._id ?? d?.id}`, form: { title: 'Edit exam', fields: examFields(false), initial: (d) => ({ name: d?.name, type: d?.type, classIds: d?.classIds, gradingSchemeId: d?.gradingSchemeId, startDate: String(d?.startDate ?? '').slice(0, 10), endDate: String(d?.endDate ?? '').slice(0, 10) }) } },
        actions: [
          {
            key: 'schedule', label: 'Set timetable of papers', method: 'PUT', path: (d) => `/exams/${d?._id ?? d?.id}/schedule`, permission: 'exams.manage', when: (d) => ['draft', 'scheduled'].includes(d?.status),
            form: { title: 'Exam schedule', submitLabel: 'Save schedule', fields: [{ kind: 'lines', name: 'entries', label: 'Papers', required: true, minItems: 1, itemLabel: 'Paper', item: [
              { kind: 'lookup', name: 'sectionId', label: 'Class section', required: true, source: sectionSource }, { kind: 'lookup', name: 'subjectId', label: 'Subject', required: true, source: subjectSource },
              { kind: 'number', name: 'maxMarks', label: 'Maximum marks', required: true, min: 1, max: 1000 }, { kind: 'number', name: 'passMarks', label: 'Pass marks', required: true, min: 0, max: 1000 },
              { kind: 'date', name: 'examDate', label: 'Date', required: true }, { kind: 'time', name: 'startTime', label: 'Start (HH:MM)' }, { kind: 'time', name: 'endTime', label: 'End (HH:MM)' }] }] },
          },
          {
            key: 'remark', label: 'Add a report-card remark', method: 'PUT', path: (d) => `/exams/${d?._id ?? d?.id}/remarks`, permission: 'results.publish', when: (d) => d?.status !== 'results_published',
            form: { title: 'Report-card remark', fields: [{ kind: 'lookup', name: 'studentId', label: 'Student', required: true, source: studentSource }, { kind: 'textarea', name: 'teacherRemark', label: 'Class teacher remark', maxLength: 300 }, { kind: 'textarea', name: 'principalRemark', label: 'Principal remark', maxLength: 300 }] },
          },
          { key: 'publish', label: 'Publish results', method: 'POST', path: (d) => `/exams/${d?._id ?? d?.id}/publish-results`, permission: 'results.publish', tone: 'primary', when: (d) => ['scheduled', 'publishing'].includes(d?.status), confirm: 'Publish results? Students and parents will be notified and the results become visible to them.', idempotent: true, successText: 'Results published' },
        ],
      },
    },
  ],
};

// ------------------------------------------------------------------ homework
const hwFields = (create: boolean): FieldDef[] => [
  ...(create ? [
    { kind: 'lookup', name: 'academicSessionId', label: 'Academic session', required: true, source: academicSessionSource } as FieldDef,
    { kind: 'lookup', name: 'sectionId', label: 'Class section', required: true, source: sectionSource } as FieldDef,
    { kind: 'lookup', name: 'subjectId', label: 'Subject', required: true, source: subjectSource } as FieldDef,
  ] : []),
  { kind: 'text', name: 'title', label: 'Title', required: create, maxLength: 150 },
  { kind: 'textarea', name: 'description', label: 'Instructions', maxLength: 5000 },
  { kind: 'datetime', name: 'dueAt', label: 'Due (YYYY-MM-DD HH:MM)', required: create },
  { kind: 'number', name: 'maxMarks', label: 'Maximum marks (optional)', min: 1, max: 1000 },
  { kind: 'switch', name: 'allowLate', label: 'Accept late submissions', default: true },
];
const homework: ModuleDef = {
  key: 'homework', title: 'Homework', icon: 'document-text-outline', blurb: 'Set homework and review submissions.', featured: true,
  screens: [
    {
      kind: 'resource', id: 'homework', title: 'Homework', icon: 'document-text-outline', permission: 'homework.read',
      list: { path: '/homework', searchable: true, filters: [{ kind: 'lookup', name: 'sectionId', label: 'Class section', source: sectionSource }, { kind: 'lookup', name: 'subjectId', label: 'Subject', source: subjectSource }, { kind: 'select', name: 'status', label: 'Status', options: opts(['draft', 'published', 'closed', 'archived']) }], row: { title: (r) => r?.title ?? guessTitle(r), subtitle: (r) => (r?.dueAt ? `Due ${formatDateTime(r.dueAt)}` : undefined), badge: (r) => badge(r?.status) } },
      create: { path: '/homework', permission: 'homework.create', form: { title: 'New homework', fields: hwFields(true) } },
      detail: {
        path: (id) => `/homework/${id}`, select: (d) => d?.homework ?? d, title: (d) => d?.title ?? 'Homework', badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Instructions', value: (d) => d?.description }, { label: 'Due', value: (d) => d?.dueAt, format: 'datetime' }, { label: 'Maximum marks', value: (d) => d?.maxMarks }, { label: 'Late allowed', value: (d) => d?.allowLate, format: 'bool' }, { label: 'Timing', value: (d) => humanize(d?.dueState ?? '') }] }],
        edit: { permission: 'homework.update', path: (d) => `/homework/${d?._id ?? d?.id}`, form: { title: 'Edit homework', fields: hwFields(false), initial: (d) => ({ title: d?.title, description: d?.description, dueAt: d?.dueAt, maxMarks: d?.maxMarks, allowLate: d?.allowLate }) } },
        actions: [
          { key: 'publish', label: 'Publish to students', method: 'POST', path: (d) => `/homework/${d?._id ?? d?.id}/publish`, permission: 'homework.publish', when: (d) => d?.status === 'draft', confirm: 'Publish this homework? Students and parents will be notified.' },
          { key: 'close', label: 'Close submissions', method: 'POST', path: (d) => `/homework/${d?._id ?? d?.id}/close`, permission: 'homework.update', tone: 'secondary', when: (d) => d?.status === 'published', confirm: 'Close this homework? Students will no longer be able to submit.' },
          { key: 'archive', label: 'Archive', method: 'POST', path: (d) => `/homework/${d?._id ?? d?.id}/archive`, permission: 'homework.update', tone: 'danger', when: (d) => d?.status === 'draft', confirm: 'Archive this draft?' },
        ],
      },
    },
    { kind: 'custom', id: 'submissions', title: 'Review submissions', icon: 'checkmark-circle-outline', blurb: 'See who submitted and give feedback', permission: 'homework.update', component: SubmissionsScreen },
  ],
};

// ------------------------------------------------------------------ timetable (academics)
const timetable: ModuleDef = {
  key: 'academics', title: 'Academics', icon: 'library-outline', blurb: 'Timetable and school calendar.',
  screens: [
    { kind: 'custom', id: 'timetable-mine', title: 'My timetable', icon: 'time-outline', permission: 'timetable.read', component: MyTimetableScreen },
    {
      kind: 'resource', id: 'timetable-periods', title: 'Periods', icon: 'alarm-outline', permission: 'timetable.read',
      list: { path: '/periods', unpaged: true, select: (d) => (Array.isArray(d) ? d : []), row: { title: (r) => r?.name ?? guessTitle(r), subtitle: (r) => `${r?.startTime ?? ''} – ${r?.endTime ?? ''}`, meta: (r) => (r?.isBreak ? 'Break' : undefined) } },
      create: { path: '/periods', permission: 'timetable.manage', form: { title: 'New period', fields: [{ kind: 'text', name: 'name', label: 'Name', required: true, maxLength: 40 }, { kind: 'integer', name: 'order', label: 'Order (1, 2, 3 …)', required: true, min: 1, max: 20 }, { kind: 'time', name: 'startTime', label: 'Starts (HH:MM)', required: true }, { kind: 'time', name: 'endTime', label: 'Ends (HH:MM)', required: true }, { kind: 'switch', name: 'isBreak', label: 'This is a break' }] } },
    },
    {
      kind: 'resource', id: 'timetable-list', title: 'Class timetables', icon: 'grid-outline', permission: 'timetable.read',
      list: { path: '/timetable', filters: [{ kind: 'lookup', name: 'sectionId', label: 'Class section', source: sectionSource }, { kind: 'select', name: 'status', label: 'Status', options: opts(['draft', 'published']) }], row: { title: (r) => `Version ${r?.version ?? '—'}`, subtitle: (r) => `Effective from ${formatDate(r?.effectiveFrom)}`, badge: (r) => badge(r?.status) } },
      detail: {
        path: (id) => `/timetable/${id}`, select: (d) => d?.timetable ?? d, title: (d) => `Timetable v${d?.version ?? ''}`, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Effective from', value: (d) => d?.effectiveFrom, format: 'date' }, { label: 'Effective to', value: (d) => d?.effectiveTo, format: 'date' }, { label: 'Status', value: (d) => d?.status, format: 'status' }] }],
        actions: [
          { key: 'publish', label: 'Publish', method: 'POST', path: (d) => `/timetable/${d?._id ?? d?.id}/publish`, permission: 'timetable.publish', when: (d) => d?.status === 'draft', confirm: 'Publish this timetable? It replaces the current one from its start date.', form: { title: 'Publish timetable', fields: [{ kind: 'date', name: 'effectiveFrom', label: 'Effective from (optional)' }] } },
          { key: 'new-version', label: 'Start a new version', method: 'POST', path: (d) => `/timetable/${d?._id ?? d?.id}/new-version`, permission: 'timetable.manage', tone: 'secondary', when: (d) => d?.status === 'published', confirm: 'Create an editable draft copy of this timetable?' },
        ],
      },
    },
  ],
};

// ------------------------------------------------------------------ parent-teacher meetings
const meetings: ModuleDef = {
  key: 'meetings', title: 'Parent-teacher meetings', icon: 'chatbubbles-outline', blurb: 'Meeting days, availability and bookings.',
  screens: [
    {
      kind: 'resource', id: 'meeting-bookings', title: 'Bookings', icon: 'calendar-outline', anyPermission: ['meetings.bookings.read', 'meetings.bookings.read_all'],
      list: { path: '/meetings/bookings', query: { upcoming: 'true' }, row: { title: (r) => r?.student?.name ?? 'Student', subtitle: (r) => `${r?.teacherName ?? 'Teacher'} · ${formatDateTime(r?.startsAt)}`, meta: (r) => r?.event?.title, badge: (r) => badge(r?.status) } },
      detail: {
        path: (id) => `/meetings/bookings/${id}`, select: (d) => d?.booking ?? d, title: (d) => d?.student?.name ?? 'Booking', subtitle: (d) => d?.teacherName, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'When', value: (d) => d?.startsAt, format: 'datetime' }, { label: 'Event', value: (d) => d?.event?.title }, { label: 'Topic', value: (d) => d?.topic }, { label: 'Outcome', value: (d) => d?.outcome?.summary }] }],
        actions: [
          { key: 'outcome', label: 'Record outcome', method: 'POST', path: (d) => `/meetings/bookings/${d?._id ?? d?.id}/outcome`, when: (d) => d?.status === 'booked', form: { title: 'Meeting outcome', fields: [{ kind: 'textarea', name: 'summary', label: 'Summary', required: true, maxLength: 2000 }, { kind: 'lines', name: 'actionItems', label: 'Action items', itemLabel: 'Action', item: [{ kind: 'text', name: 'text', label: 'What needs to happen', required: true, maxLength: 300 }, { kind: 'select', name: 'owner', label: 'Who', required: true, options: opts(['parent', 'teacher', 'school']) }] }] } },
          { key: 'no-show', label: 'Mark no-show', method: 'POST', path: (d) => `/meetings/bookings/${d?._id ?? d?.id}/no-show`, tone: 'secondary', when: (d) => d?.status === 'booked', confirm: 'Mark the parent as not attending?' },
          { key: 'cancel', label: 'Cancel meeting', method: 'POST', path: (d) => `/meetings/bookings/${d?._id ?? d?.id}/cancel`, tone: 'danger', when: (d) => d?.status === 'booked', form: { title: 'Cancel meeting', submitLabel: 'Cancel meeting', fields: [{ kind: 'textarea', name: 'reason', label: 'Reason (the parent is told)', required: true, maxLength: 500 }] } },
        ],
      },
    },
    {
      kind: 'resource', id: 'meeting-events', title: 'Meeting days', icon: 'today-outline', anyPermission: ['meetings.events.read', 'meetings.events.manage', 'meetings.availability.manage'],
      list: { path: '/meetings/events', searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['draft', 'published', 'closed', 'cancelled']) }], row: { title: (r) => r?.title ?? guessTitle(r), subtitle: (r) => `${formatDate(r?.startDate)} – ${formatDate(r?.endDate)}`, badge: (r) => badge(r?.status) } },
      create: { path: '/meetings/events', permission: 'meetings.events.manage', form: { title: 'New meeting day', fields: [
        { kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 120 }, { kind: 'textarea', name: 'description', label: 'Description', maxLength: 1000 },
        { kind: 'lookup', name: 'academicSessionId', label: 'Academic session', source: academicSessionSource }, { kind: 'lookupMulti', name: 'classIds', label: 'Classes (blank = all)', source: classSource },
        { kind: 'date', name: 'startDate', label: 'First day', required: true }, { kind: 'date', name: 'endDate', label: 'Last day', required: true },
        { kind: 'integer', name: 'slotMinutes', label: 'Minutes per meeting (5-60)', required: true, min: 5, max: 60 }, { kind: 'select', name: 'mode', label: 'Mode', options: opts(['in_person', 'online', 'phone']) },
        { kind: 'text', name: 'location', label: 'Location', maxLength: 120 }, { kind: 'text', name: 'meetingLink', label: 'Meeting link', maxLength: 300 },
        { kind: 'datetime', name: 'bookingOpensAt', label: 'Booking opens' }, { kind: 'datetime', name: 'bookingClosesAt', label: 'Booking closes' },
        { kind: 'integer', name: 'maxBookingsPerStudent', label: 'Meetings per student', min: 1, max: 20 }, { kind: 'integer', name: 'cancelCutoffHours', label: 'Parents can cancel until (hours before)', min: 0, max: 168 }] } },
      detail: {
        path: (id) => `/meetings/events/${id}`, select: (d) => d?.event ?? d, title: (d) => d?.title ?? 'Meeting day', badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Dates', value: (d) => `${formatDate(d?.startDate)} – ${formatDate(d?.endDate)}` }, { label: 'Slot length', value: (d) => (d?.slotMinutes ? `${d.slotMinutes} minutes` : undefined) }, { label: 'Mode', value: (d) => humanize(d?.mode ?? '') }, { label: 'Location', value: (d) => d?.location }, { label: 'Link', value: (d) => d?.meetingLink }, { label: 'Booking opens', value: (d) => d?.bookingOpensAt, format: 'datetime' }, { label: 'Booking closes', value: (d) => d?.bookingClosesAt, format: 'datetime' }] }],
        actions: [
          { key: 'availability', label: 'Set my availability', method: 'PUT', path: (d) => `/meetings/events/${d?._id ?? d?.id}/availability`, when: (d) => ['draft', 'published'].includes(d?.status), form: { title: 'My availability', fields: [{ kind: 'lines', name: 'windows', label: 'Time windows', required: true, minItems: 1, itemLabel: 'Window', item: [{ kind: 'date', name: 'date', label: 'Date', required: true }, { kind: 'time', name: 'from', label: 'From (HH:MM)', required: true }, { kind: 'time', name: 'to', label: 'To (HH:MM)', required: true }] }] } },
          { key: 'publish', label: 'Publish', method: 'POST', path: (d) => `/meetings/events/${d?._id ?? d?.id}/publish`, permission: 'meetings.events.manage', when: (d) => d?.status === 'draft', confirm: 'Publish this meeting day so parents can book?' },
          { key: 'close', label: 'Close booking', method: 'POST', path: (d) => `/meetings/events/${d?._id ?? d?.id}/close`, permission: 'meetings.events.manage', tone: 'secondary', when: (d) => d?.status === 'published', confirm: 'Close this meeting day?' },
          { key: 'cancel', label: 'Cancel meeting day', method: 'POST', path: (d) => `/meetings/events/${d?._id ?? d?.id}/cancel`, permission: 'meetings.events.manage', tone: 'danger', when: (d) => ['draft', 'published'].includes(d?.status), form: { title: 'Cancel meeting day', submitLabel: 'Cancel meeting day', fields: [{ kind: 'textarea', name: 'reason', label: 'Reason', required: true, maxLength: 500 }] } },
        ],
        edit: { permission: 'meetings.events.manage', path: (d) => `/meetings/events/${d?._id ?? d?.id}`, form: { title: 'Edit meeting day', fields: [{ kind: 'text', name: 'title', label: 'Title', maxLength: 120 }, { kind: 'textarea', name: 'description', label: 'Description', maxLength: 1000 }, { kind: 'text', name: 'location', label: 'Location', maxLength: 120 }, { kind: 'text', name: 'meetingLink', label: 'Meeting link', maxLength: 300 }], initial: (d) => ({ title: d?.title, description: d?.description, location: d?.location, meetingLink: d?.meetingLink }) } },
      },
    },
  ],
};

// ------------------------------------------------------------------ compliance (APAAR / UDISE+)
const SUB_STATUS = ['draft', 'validated', 'submitted', 'accepted', 'rejected'];
const compliance: ModuleDef = {
  key: 'compliance', title: 'Compliance', icon: 'shield-checkmark-outline', blurb: 'APAAR, consent and UDISE+ readiness.',
  screens: [
    {
      kind: 'report', id: 'compliance-dashboard', title: 'Readiness dashboard', icon: 'speedometer-outline', permission: 'compliance.submissions.read', path: '/compliance/dashboard', manual: false,
      note: 'Counts only. This app checks the format of IDs; it never confirms them with the official portals.',
      summary: (d) => [{ label: 'Active students', value: d?.activeStudents ?? 0, format: 'number' }, { label: 'With PEN', value: d?.withPen ?? 0, format: 'number' }, { label: 'Consent granted', value: d?.consent?.granted ?? 0, format: 'number' }, { label: 'Consent withdrawn', value: d?.consent?.withdrawn ?? 0, format: 'number' }, { label: 'Consent not recorded', value: d?.consent?.notRecorded ?? 0, format: 'number' }],
      tables: [{ title: 'APAAR status', rows: (d) => Object.entries(d?.apaar ?? {}).map(([status, count]) => ({ status, count })), columns: [{ label: 'Status', value: (r) => humanize(r?.status ?? '') }, { label: 'Students', value: (r) => r?.count, format: 'number' }] }],
    },
    {
      kind: 'resource', id: 'compliance-submissions', title: 'UDISE+ submissions', icon: 'cloud-upload-outline', permission: 'compliance.submissions.read',
      list: { path: '/compliance/submissions', searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(SUB_STATUS) }], row: { title: (r) => r?.title ?? r?.referenceNo ?? guessTitle(r), subtitle: (r) => r?.referenceNo, badge: (r) => badge(r?.status) } },
      create: { path: '/compliance/submissions', permission: 'compliance.submissions.manage', form: { title: 'New submission', fields: [{ kind: 'lookup', name: 'academicSessionId', label: 'Academic session', required: true, source: academicSessionSource }, { kind: 'text', name: 'title', label: 'Title', maxLength: 100 }] } },
      detail: {
        path: (id) => `/compliance/submissions/${id}`, select: (d) => d?.submission ?? d, title: (d) => d?.title ?? 'Submission', subtitle: (d) => d?.referenceNo, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Reference no.', value: (d) => d?.referenceNo }, { label: 'Ready', value: (d) => (d?.snapshot?.readyPercent !== undefined ? `${d.snapshot.readyPercent}%` : undefined) }, { label: 'Students with errors', value: (d) => d?.snapshot?.withErrors }, { label: 'Submitted', value: (d) => d?.submittedAt, format: 'datetime' }, { label: 'Outcome note', value: (d) => d?.outcomeNote }] }],
        actions: [
          { key: 'validate', label: 'Run checks', method: 'POST', path: (d) => `/compliance/submissions/${d?._id ?? d?.id}/validate`, permission: 'compliance.submissions.manage', when: (d) => ['draft', 'validated'].includes(d?.status) },
          { key: 'submit', label: 'Mark as submitted', method: 'POST', path: (d) => `/compliance/submissions/${d?._id ?? d?.id}/submit`, permission: 'compliance.submissions.manage', when: (d) => d?.status === 'validated', form: { title: 'Mark as submitted', fields: [{ kind: 'text', name: 'referenceNo', label: 'Portal reference number', required: true, maxLength: 60, help: 'Enter the reference the official portal gave you. This app does not submit anything for you.' }] } },
          { key: 'outcome', label: 'Record outcome', method: 'POST', path: (d) => `/compliance/submissions/${d?._id ?? d?.id}/outcome`, permission: 'compliance.submissions.manage', when: (d) => d?.status === 'submitted', form: { title: 'Outcome', fields: [{ kind: 'select', name: 'outcome', label: 'Outcome', required: true, options: opts(['accepted', 'rejected']) }, { kind: 'textarea', name: 'note', label: 'Note (required if rejected)', maxLength: 500 }] } },
          { key: 'reopen', label: 'Reopen', method: 'POST', path: (d) => `/compliance/submissions/${d?._id ?? d?.id}/reopen`, permission: 'compliance.submissions.manage', tone: 'secondary', when: (d) => ['rejected', 'validated'].includes(d?.status), confirm: 'Reopen this submission as a draft?' },
        ],
      },
    },
    {
      kind: 'resource', id: 'compliance-students', title: 'Student records', icon: 'people-outline', anyPermission: ['compliance.records.update', 'compliance.records.validate', 'compliance.consents.read'],
      list: { path: '/compliance/students', searchable: true, filters: [{ kind: 'lookup', name: 'sectionId', label: 'Class section', source: sectionSource }, { kind: 'select', name: 'apaarStatus', label: 'APAAR status', options: opts(['not_started', 'consent_pending', 'submitted', 'generated', 'rejected', 'consent_withdrawn']) }], row: { title: (r) => [r?.firstName, r?.lastName].filter(Boolean).join(' ') || guessTitle(r), subtitle: (r) => r?.admissionNumber } },
      detail: {
        path: (id) => `/compliance/students/${id}`, title: (d) => d?.student?.name ?? 'Student',
        sections: [
          { title: 'Student', fields: [{ label: 'Admission no.', value: (d) => d?.student?.admissionNumber }, { label: 'Date of birth', value: (d) => d?.student?.dateOfBirth, format: 'date' }] },
          { title: 'APAAR consent', fields: [{ label: 'Granted', value: (d) => d?.consent?.granted, format: 'bool' }, { label: 'Latest', value: (d) => humanize(d?.consent?.latest?.status ?? '') }] },
          { title: 'Problems to fix', fields: [{ label: 'Issues', format: 'list', value: (d) => (d?.problems ?? []).map((p: any) => p?.message ?? p?.code ?? guessTitle(p)) }] },
        ],
        actions: [{ key: 'consent', label: 'Record consent', method: 'POST', path: (d) => `/compliance/students/${d?.student?._id}/consents`, permission: 'compliance.consents.record', form: { title: 'Record consent', fields: [{ kind: 'select', name: 'status', label: 'Decision', required: true, options: opts(['granted', 'withdrawn']) }, { kind: 'text', name: 'givenByName', label: 'Given by (name)', required: true, maxLength: 100 }, { kind: 'text', name: 'relationship', label: 'Relationship', maxLength: 30 }, { kind: 'select', name: 'mode', label: 'How it was taken', required: true, options: opts(['paper_form', 'digital', 'in_person_recorded']) }, { kind: 'textarea', name: 'note', label: 'Note', maxLength: 300 }] } }],
      },
    },
  ],
};

export const modules: ModuleDef[] = [attendance, examinations, homework, timetable, meetings, compliance];
