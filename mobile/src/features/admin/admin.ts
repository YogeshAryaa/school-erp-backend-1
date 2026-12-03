import type { ActionDef, FieldDef, FormDef, LookupSource, ModuleDef, ReportDef, ResourceScreen } from '../../engine/types';
import { opts } from '../../engine/types';
import { formatDate, guessTitle, humanize, statusTone } from '../../lib/format';
import { academicSessionSource, classSource } from '../../lib/sources';
import { ClassDefaultsScreen, ExamAnalysisScreen, ExportsScreen, ImportTemplateScreen, PortalAccountsScreen, SchoolScreen, SettingsScreen } from './adminScreens';
import {
  AUDIENCE_GROUPS, LOCATION_TYPES, SIMPLE_SCOPES, assignmentCheck, audienceCheck, bandProblems, calendarCheck, gradingCheck, gradingFields, gradingToForm, importProblemsText, importTypeOptions, sessionCheck, SESSION_NEXT, userCheck,
} from './adminLogic';

const badge = (s: any) => (s ? { text: humanize(String(s)), tone: statusTone(s) } : undefined);
const idOf = (d: any) => d?._id ?? d?.id;
const STATUS = (values: string[]): FieldDef => ({ kind: 'select', name: 'status', label: 'Status', options: opts(values) });
const roleSource: LookupSource = { path: '/roles', label: (r) => r?.name ?? 'Role', searchParam: false };
const locationSource: LookupSource = { path: '/locations', query: { status: 'active' }, label: (r) => [r?.name, r?.code ? `(${r.code})` : ''].filter(Boolean).join(' ') || 'Place' };
const archive = (path: (d: any) => string, noun: string, permission: string): ActionDef => ({ key: 'archive', label: 'Archive', method: 'DELETE', path: (d) => path(d), permission, tone: 'danger', confirm: `Archive this ${noun}? It stops being offered for new records; existing records keep it.`, when: (d) => d?.status !== 'archived', after: 'back' });

// ------------------------------------------------------------------ administration
const userFields = (create: boolean): FieldDef[] => [
  { kind: 'text', name: 'name', label: 'Full name', required: create, maxLength: 120 },
  { kind: 'email', name: 'email', label: 'Email' },
  { kind: 'phone', name: 'phone', label: 'Mobile number', pattern: '^\\+?[0-9]{8,15}$', patternMessage: '8 to 15 digits' },
  { kind: 'text', name: 'username', label: 'Username', pattern: '^[A-Za-z0-9._-]{3,40}$', patternMessage: '3 to 40 letters, digits . _ -', maxLength: 40 },
  { kind: 'select', name: 'preferredLanguage', label: 'Language', options: [{ value: 'en', label: 'English' }, { value: 'hi', label: 'Hindi' }] },
];
const assignRoleForm: FormDef = {
  title: 'Give a role', submitLabel: 'Give role',
  fields: [
    { kind: 'lookup', name: 'roleId', label: 'Role', required: true, source: roleSource },
    { kind: 'select', name: 'scope.type', label: 'Applies to', options: opts(SIMPLE_SCOPES), help: 'Leave blank to use the role\'s usual reach. Reach limited to one class, section, subject or department is set on the web app.' },
    { kind: 'date', name: 'effectiveFrom', label: 'From (optional)' },
    { kind: 'date', name: 'effectiveTo', label: 'Until (optional)' },
  ],
  check: assignmentCheck,
};

const users: ResourceScreen = {
  kind: 'resource', id: 'users', title: 'People with logins', icon: 'people-circle-outline', blurb: 'Staff and other accounts, and their roles', permission: 'users.read',
  list: { path: '/users', searchable: true, filters: [STATUS(['active', 'disabled', 'invited'])], row: { title: (r) => r?.name ?? guessTitle(r), subtitle: (r) => r?.email ?? r?.phone ?? r?.username, badge: (r) => badge(r?.status) } },
  create: { path: '/users', permission: 'users.create', form: { title: 'New login', submitLabel: 'Create and invite', fields: userFields(true), check: (v) => userCheck(v, true) } },
  detail: {
    path: (id) => `/users/${id}`, select: (d) => d?.user ?? d, title: (d) => d?.name ?? 'Person', subtitle: (d) => d?.email ?? d?.phone ?? d?.username, badge: (d) => badge(d?.status),
    sections: [{ fields: [{ label: 'Email', value: (d) => d?.email }, { label: 'Mobile', value: (d) => d?.phone }, { label: 'Username', value: (d) => d?.username }, { label: 'Language', value: (d) => (d?.preferredLanguage === 'hi' ? 'Hindi' : 'English') }, { label: 'Status', value: (d) => d?.status, format: 'status' }, { label: 'Last sign-in', value: (d) => d?.lastLoginAt, format: 'datetime' }] }],
    edit: { permission: 'users.update', path: (d) => `/users/${idOf(d)}`, form: { title: 'Edit login', fields: userFields(false), initial: (d) => ({ name: d?.name, email: d?.email, phone: d?.phone, username: d?.username, preferredLanguage: d?.preferredLanguage }) } },
    actions: [
      { key: 'assign', label: 'Give a role', method: 'POST', path: (d) => `/users/${idOf(d)}/role-assignments`, permission: 'users.roles.assign', form: assignRoleForm, successText: 'Role given.' },
      { key: 'disable', label: 'Disable login', method: 'POST', path: (d) => `/users/${idOf(d)}/disable`, permission: 'users.disable', tone: 'danger', when: (d) => d?.status !== 'disabled', confirm: 'Disable this login? The person is signed out and cannot sign in until it is enabled again.' },
      { key: 'enable', label: 'Enable login', method: 'POST', path: (d) => `/users/${idOf(d)}/enable`, permission: 'users.disable', when: (d) => d?.status === 'disabled', confirm: 'Let this person sign in again?' },
    ],
  },
};

const roles: ResourceScreen = {
  kind: 'resource', id: 'roles', title: 'Roles', icon: 'key-outline', blurb: 'What each role can do (view only)', permission: 'roles.read',
  list: { path: '/roles', unpaged: true, select: (d) => (Array.isArray(d) ? d : d?.roles ?? []), row: { title: (r) => r?.name ?? guessTitle(r), subtitle: (r) => r?.key, meta: (r) => `${(r?.permissions ?? []).length} permissions · reach: ${humanize(r?.defaultScope ?? 'school')}`, badge: (r) => (r?.isSystem ? { text: 'Built in', tone: 'info' } : undefined) } },
  detail: {
    path: (id) => `/roles/${id}`, fromList: true, select: (d) => d, title: (d) => d?.name ?? 'Role', subtitle: (d) => d?.key,
    sections: [
      { fields: [{ label: 'Usual reach', value: (d) => humanize(d?.defaultScope ?? 'school') }, { label: 'Built in', value: (d) => !!d?.isSystem, format: 'bool' }, { label: 'Permissions', value: (d) => (d?.permissions ?? []).length }] },
      { title: 'Permission codes', fields: [{ label: 'Allowed', value: (d) => [...(d?.permissions ?? [])].sort(), format: 'list' }] },
    ],
  },
};

const locations: ResourceScreen = {
  kind: 'resource', id: 'locations', title: 'Buildings and rooms', icon: 'business-outline', blurb: 'Campuses, buildings, floors and rooms', permission: 'locations.read',
  list: { path: '/locations', searchable: true, filters: [{ kind: 'select', name: 'type', label: 'Type', options: opts(LOCATION_TYPES) }, STATUS(['active', 'archived'])], row: { title: (r) => r?.name ?? guessTitle(r), subtitle: (r) => `${humanize(r?.type ?? '')} · ${r?.code ?? ''}`, meta: (r) => (r?.capacity ? `Capacity ${r.capacity}` : undefined), badge: (r) => (r?.status === 'archived' ? badge(r.status) : undefined) } },
  create: {
    path: '/locations', permission: 'locations.manage',
    form: {
      title: 'New place', fields: [
        { kind: 'select', name: 'type', label: 'Type', required: true, options: opts(LOCATION_TYPES), help: 'A floor sits in a building; a room sits in a floor or building; a building can be top-level or in a campus.' },
        { kind: 'text', name: 'name', label: 'Name', required: true, maxLength: 80 },
        { kind: 'text', name: 'code', label: 'Code', required: true, pattern: '^[A-Za-z0-9_-]{1,30}$', patternMessage: 'Letters, digits, - and _ only', maxLength: 30, help: 'Must be unique in the school.' },
        { kind: 'lookup', name: 'parentId', label: 'Inside (optional for a campus)', source: locationSource },
        { kind: 'integer', name: 'capacity', label: 'Capacity (optional)', min: 0, max: 5000 },
      ],
    },
  },
  detail: {
    path: (id) => `/locations/${id}`, fromList: true, select: (d) => d, title: (d) => d?.name ?? 'Place', subtitle: (d) => `${humanize(d?.type ?? '')} · ${d?.code ?? ''}`, badge: (d) => badge(d?.status),
    sections: [{ fields: [{ label: 'Type', value: (d) => humanize(d?.type ?? '') }, { label: 'Code', value: (d) => d?.code }, { label: 'Capacity', value: (d) => d?.capacity }, { label: 'Status', value: (d) => d?.status, format: 'status' }] }],
    edit: { permission: 'locations.manage', path: (d) => `/locations/${idOf(d)}`, form: { title: 'Edit place', fields: [{ kind: 'text', name: 'name', label: 'Name', required: true, maxLength: 80 }, { kind: 'integer', name: 'capacity', label: 'Capacity', min: 0, max: 5000 }], initial: (d) => ({ name: d?.name, capacity: d?.capacity === null || d?.capacity === undefined ? '' : String(d.capacity) }) } },
    actions: [archive((d) => `/locations/${idOf(d)}`, 'place', 'locations.manage')],
  },
};

const galleryItems = (type: 'photo' | 'video') => (d: any) => (d?.items ?? []).filter((i: any) => i?.type === type);
const galleryScreen = (type: 'photo' | 'video'): ResourceScreen => ({
  kind: 'resource', id: type === 'photo' ? 'gallery-photos' : 'gallery-videos', title: type === 'photo' ? 'Gallery photos' : 'Gallery videos', icon: type === 'photo' ? 'images-outline' : 'videocam-outline', blurb: type === 'photo' ? 'Photos shown on the school page' : 'YouTube or Vimeo links', permission: 'schools.read',
  list: { path: '/school/gallery', unpaged: true, select: galleryItems(type), row: { title: (r) => r?.caption || (type === 'photo' ? 'Photo' : 'Video'), subtitle: (r) => (type === 'video' ? r?.url : undefined), meta: (r) => `Added ${formatDate(r?.addedAt)}` }, emptyText: type === 'photo' ? 'No photos yet.' : 'No videos yet.' },
  create: type === 'photo'
    ? { path: '/school/gallery', permission: 'schools.update', form: { title: 'Add a photo', multipart: true, submitLabel: 'Upload', fields: [{ kind: 'file', name: 'file', label: 'Photo', required: true, accept: 'image' }, { kind: 'text', name: 'caption', label: 'Caption (optional)', maxLength: 200 }] } }
    : { path: '/school/gallery/videos', permission: 'schools.update', form: { title: 'Add a video link', fields: [{ kind: 'text', name: 'url', label: 'Link (https, YouTube or Vimeo)', required: true, pattern: '^https://', patternMessage: 'Use an https link', maxLength: 300 }, { kind: 'text', name: 'title', label: 'Title', maxLength: 200 }] } },
  detail: { path: (id) => `/school/gallery/${id}`, fromList: true, select: (d) => d, title: (d) => d?.caption || (type === 'photo' ? 'Photo' : 'Video'), sections: [{ fields: [{ label: 'Added', value: (d) => d?.addedAt, format: 'date' }, ...(type === 'video' ? [{ label: 'Link', value: (d: any) => d?.url }] : [])] }], actions: [{ key: 'remove', label: 'Remove', method: 'DELETE', path: (d) => `/school/gallery/${idOf(d)}`, permission: 'schools.update', tone: 'danger', confirm: 'Remove this from the gallery?', after: 'back' }] },
});

const administration: ModuleDef = {
  key: 'administration', title: 'Administration', icon: 'settings-outline', blurb: 'School profile, settings, logins, roles and places.', featured: true,
  screens: [
    { kind: 'custom', id: 'school', title: 'School profile', icon: 'school-outline', blurb: 'Name, address, contact and logo', permission: 'schools.read', component: SchoolScreen },
    { kind: 'custom', id: 'settings', title: 'School settings', icon: 'options-outline', blurb: 'Attendance, fees, HR, library, approvals and more', permission: 'schools.read', component: SettingsScreen },
    users, roles, locations,
    { kind: 'custom', id: 'portal-accounts', title: 'Parent and student portal logins', icon: 'person-add-outline', blurb: 'Invite a guardian or student, or remove their access', permission: 'portal.accounts.manage', component: PortalAccountsScreen },
    galleryScreen('photo'), galleryScreen('video'),
  ],
};

// ------------------------------------------------------------------ academics (merged with the timetable screens)
const sessionFields = (): FieldDef[] => [
  { kind: 'text', name: 'name', label: 'Name (e.g. 2026-27)', required: true, minLength: 3, maxLength: 40 },
  { kind: 'date', name: 'startDate', label: 'Starts', required: true }, { kind: 'date', name: 'endDate', label: 'Ends', required: true },
];
const sessionAction = (to: 'activate' | 'close' | 'archive', label: string, perm: string, confirm: string, tone: ActionDef['tone'] = 'secondary'): ActionDef => ({
  key: to, label, method: 'POST', path: (d) => `/academic-sessions/${idOf(d)}/${to}`, permission: perm, tone, confirm, when: (d) => (SESSION_NEXT[d?.status] ?? []).includes(to === 'activate' ? 'active' : to === 'close' ? 'closed' : 'archived'),
});
const sessions: ResourceScreen = {
  kind: 'resource', id: 'academic-sessions', title: 'Academic years', icon: 'calendar-number-outline', blurb: 'Create, start and close the school year', permission: 'academic_sessions.read',
  list: { path: '/academic-sessions', searchable: false, filters: [STATUS(['planned', 'active', 'closed', 'archived'])], row: { title: (r) => r?.name ?? guessTitle(r), subtitle: (r) => `${formatDate(r?.startDate)} to ${formatDate(r?.endDate)}`, badge: (r) => badge(r?.status) } },
  create: { path: '/academic-sessions', permission: 'academic_sessions.create', form: { title: 'New academic year', fields: sessionFields(), check: sessionCheck } },
  detail: {
    path: (id) => `/academic-sessions/${id}`, select: (d) => d?.session ?? d?.academicSession ?? d, title: (d) => d?.name ?? 'Academic year', subtitle: (d) => `${formatDate(d?.startDate)} to ${formatDate(d?.endDate)}`, badge: (d) => badge(d?.status),
    sections: [{ fields: [{ label: 'Starts', value: (d) => d?.startDate, format: 'date' }, { label: 'Ends', value: (d) => d?.endDate, format: 'date' }, { label: 'Status', value: (d) => d?.status, format: 'status' }, { label: 'Started on', value: (d) => d?.activatedAt, format: 'datetime' }, { label: 'Closed on', value: (d) => d?.closedAt, format: 'datetime' }] }],
    edit: { permission: 'academic_sessions.update', path: (d) => `/academic-sessions/${idOf(d)}`, form: { title: 'Edit academic year', fields: sessionFields().map((f) => ({ ...f, required: false }) as FieldDef), initial: (d) => ({ name: d?.name, startDate: String(d?.startDate ?? '').slice(0, 10), endDate: String(d?.endDate ?? '').slice(0, 10) }), check: sessionCheck } },
    actions: [
      sessionAction('activate', 'Make this the current year', 'academic_sessions.update', 'Make this the current academic year? Only one year can be current; the server refuses if another one is.'),
      sessionAction('close', 'Close this year', 'academic_sessions.close', 'Close this academic year? Closed years are history and cannot be changed.', 'danger'),
      sessionAction('archive', 'Archive', 'academic_sessions.update', 'Archive this academic year?', 'danger'),
    ],
  },
};

const EVENT_TYPES = ['holiday', 'vacation', 'working_day', 'event', 'exam_period'];
const eventFields = (create: boolean): FieldDef[] => [
  ...(create ? [{ kind: 'lookup', name: 'academicSessionId', label: 'Academic year', required: true, source: academicSessionSource } as FieldDef] : []),
  { kind: 'select', name: 'type', label: 'Type', required: true, options: opts(EVENT_TYPES) },
  { kind: 'text', name: 'title', label: 'Title', required: true, minLength: 2, maxLength: 120 },
  { kind: 'date', name: 'startDate', label: 'Starts', required: true }, { kind: 'date', name: 'endDate', label: 'Ends', required: true },
];
const calendar: ResourceScreen = {
  kind: 'resource', id: 'calendar', title: 'School calendar', icon: 'calendar-outline', blurb: 'Holidays, vacations, events and exam periods', permission: 'calendar.read',
  list: { path: '/calendar/events', searchable: true, filters: [{ kind: 'lookup', name: 'academicSessionId', label: 'Academic year', source: academicSessionSource }, { kind: 'select', name: 'type', label: 'Type', options: opts(EVENT_TYPES) }, STATUS(['active', 'archived'])], row: { title: (r) => r?.title ?? guessTitle(r), subtitle: (r) => `${formatDate(r?.startDate)}${r?.endDate && r.endDate !== r.startDate ? ` to ${formatDate(r.endDate)}` : ''}`, meta: (r) => humanize(r?.type ?? ''), badge: (r) => (r?.status === 'archived' ? badge(r.status) : undefined) } },
  create: { path: '/calendar/events', permission: 'calendar.manage', form: { title: 'New calendar entry', fields: eventFields(true), check: calendarCheck } },
  detail: {
    path: (id) => `/calendar/events/${id}`, fromList: true, select: (d) => d, title: (d) => d?.title ?? 'Entry', subtitle: (d) => humanize(d?.type ?? ''),
    sections: [{ fields: [{ label: 'Type', value: (d) => humanize(d?.type ?? '') }, { label: 'Starts', value: (d) => d?.startDate, format: 'date' }, { label: 'Ends', value: (d) => d?.endDate, format: 'date' }] }],
    edit: { permission: 'calendar.manage', path: (d) => `/calendar/events/${idOf(d)}`, form: { title: 'Edit calendar entry', fields: eventFields(false), initial: (d) => ({ type: d?.type, title: d?.title, startDate: String(d?.startDate ?? '').slice(0, 10), endDate: String(d?.endDate ?? '').slice(0, 10) }), check: calendarCheck } },
    actions: [{ key: 'remove', label: 'Remove', method: 'DELETE', path: (d) => `/calendar/events/${idOf(d)}`, permission: 'calendar.manage', tone: 'danger', confirm: 'Remove this calendar entry?', after: 'back' }],
  },
};

const workingDays: ReportDef = {
  kind: 'report', id: 'working-days', title: 'Working days', icon: 'today-outline', blurb: 'How many school days fall in a period', permission: 'calendar.read', path: '/calendar/working-days', manual: true,
  params: [{ kind: 'lookup', name: 'academicSessionId', label: 'Academic year', required: true, source: academicSessionSource }, { kind: 'date', name: 'from', label: 'From (optional)' }, { kind: 'date', name: 'to', label: 'To (optional)' }],
  note: 'Counts days that are not weekly offs, holidays or vacations. The period must lie inside the academic year.',
  summary: (d) => [{ label: 'Working days', value: d?.count ?? 0, format: 'number' }, { label: 'From', value: d?.from ?? '—', format: 'text' }, { label: 'To', value: d?.to ?? '—', format: 'text' }],
};

const GRADE_OPTIONS = Array.from({ length: 13 }, (_, i) => ({ value: String(i), label: i === 0 ? 'Pre-primary' : `Class ${i}` }));
const classes: ResourceScreen = {
  kind: 'resource', id: 'classes', title: 'Classes', icon: 'layers-outline', blurb: 'Class 1 to 12 and pre-primary', permission: 'classes.read',
  list: { path: '/classes', searchable: true, filters: [STATUS(['active', 'archived'])], row: { title: (r) => r?.name ?? guessTitle(r), subtitle: (r) => (r?.gradeLevel === 0 ? 'Pre-primary' : `Grade level ${r?.gradeLevel}`), badge: (r) => (r?.status === 'archived' ? badge(r.status) : undefined) } },
  create: { path: '/classes', permission: 'classes.create', form: { title: 'New class', fields: [{ kind: 'text', name: 'name', label: 'Name', required: true, maxLength: 40 }, { kind: 'select', name: 'gradeLevel', label: 'Grade level', required: true, options: GRADE_OPTIONS }, { kind: 'integer', name: 'displayOrder', label: 'Display order (optional)', min: 0, max: 100 }], toBody: (b) => ({ ...b, gradeLevel: Number(b.gradeLevel) }) } },
  detail: {
    path: (id) => `/classes/${id}`, fromList: true, select: (d) => d, title: (d) => d?.name ?? 'Class', badge: (d) => badge(d?.status),
    sections: [{ fields: [{ label: 'Grade level', value: (d) => (d?.gradeLevel === 0 ? 'Pre-primary' : d?.gradeLevel) }, { label: 'Display order', value: (d) => d?.displayOrder }] }],
    edit: { permission: 'classes.update', path: (d) => `/classes/${idOf(d)}`, form: { title: 'Edit class', fields: [{ kind: 'text', name: 'name', label: 'Name', maxLength: 40 }, { kind: 'integer', name: 'displayOrder', label: 'Display order', min: 0, max: 100 }], initial: (d) => ({ name: d?.name, displayOrder: d?.displayOrder === undefined ? '' : String(d.displayOrder) }) } },
    actions: [archive((d) => `/classes/${idOf(d)}`, 'class', 'classes.archive')],
  },
};
const sectionFormFields = (create: boolean): FieldDef[] => [
  ...(create ? [{ kind: 'lookup', name: 'academicSessionId', label: 'Academic year', required: true, source: academicSessionSource } as FieldDef, { kind: 'lookup', name: 'classId', label: 'Class', required: true, source: classSource } as FieldDef] : []),
  { kind: 'text', name: 'name', label: 'Section name (e.g. A)', required: create, maxLength: 20 },
  { kind: 'integer', name: 'capacity', label: 'Capacity (1-200)', min: 1, max: 200 },
  { kind: 'lookup', name: 'roomId', label: 'Room (optional)', source: locationSource },
];
const sections: ResourceScreen = {
  kind: 'resource', id: 'sections', title: 'Sections', icon: 'grid-outline', blurb: 'Sections of each class, per academic year', permission: 'sections.read',
  list: { path: '/sections', searchable: false, filters: [{ kind: 'lookup', name: 'academicSessionId', label: 'Academic year', source: academicSessionSource }, { kind: 'lookup', name: 'classId', label: 'Class', source: classSource }, STATUS(['active', 'archived'])], row: { title: (r) => `Section ${r?.name ?? ''}`, subtitle: (r) => (r?.capacity ? `Capacity ${r.capacity}` : undefined), badge: (r) => (r?.status === 'archived' ? badge(r.status) : undefined) } },
  create: { path: '/sections', permission: 'sections.create', form: { title: 'New section', fields: sectionFormFields(true) } },
  detail: {
    path: (id) => `/sections/${id}`, fromList: true, select: (d) => d, title: (d) => `Section ${d?.name ?? ''}`, badge: (d) => badge(d?.status),
    sections: [{ fields: [{ label: 'Capacity', value: (d) => d?.capacity }, { label: 'Status', value: (d) => d?.status, format: 'status' }] }],
    edit: { permission: 'sections.update', path: (d) => `/sections/${idOf(d)}`, form: { title: 'Edit section', fields: sectionFormFields(false), initial: (d) => ({ name: d?.name, capacity: d?.capacity === undefined ? '' : String(d.capacity) }) } },
    actions: [archive((d) => `/sections/${idOf(d)}`, 'section', 'sections.archive')],
  },
};

const SUBJECT_CATEGORIES = ['core', 'language', 'elective', 'co_scholastic', 'activity'];
const subjects: ResourceScreen = {
  kind: 'resource', id: 'subjects', title: 'Subjects', icon: 'book-outline', blurb: 'Subjects taught in the school', permission: 'subjects.read',
  list: { path: '/subjects', searchable: true, filters: [{ kind: 'select', name: 'category', label: 'Category', options: opts(SUBJECT_CATEGORIES) }, STATUS(['active', 'archived'])], row: { title: (r) => r?.name ?? guessTitle(r), subtitle: (r) => r?.code, meta: (r) => humanize(r?.category ?? ''), badge: (r) => (r?.status === 'archived' ? badge(r.status) : undefined) } },
  create: { path: '/subjects', permission: 'subjects.create', form: { title: 'New subject', fields: [{ kind: 'text', name: 'code', label: 'Code (e.g. MATH)', required: true, pattern: '^[A-Za-z0-9_-]{2,20}$', patternMessage: 'Letters, digits, - and _ (2-20)', maxLength: 20 }, { kind: 'text', name: 'name', label: 'Name', required: true, maxLength: 80 }, { kind: 'select', name: 'category', label: 'Category', options: opts(SUBJECT_CATEGORIES), default: 'core' }] } },
  detail: {
    path: (id) => `/subjects/${id}`, fromList: true, select: (d) => d, title: (d) => d?.name ?? 'Subject', subtitle: (d) => d?.code, badge: (d) => badge(d?.status),
    sections: [{ fields: [{ label: 'Code', value: (d) => d?.code }, { label: 'Category', value: (d) => humanize(d?.category ?? '') }] }],
    edit: { permission: 'subjects.update', path: (d) => `/subjects/${idOf(d)}`, form: { title: 'Edit subject', fields: [{ kind: 'text', name: 'name', label: 'Name', maxLength: 80 }, { kind: 'select', name: 'category', label: 'Category', options: opts(SUBJECT_CATEGORIES) }], initial: (d) => ({ name: d?.name, category: d?.category }) } },
    actions: [archive((d) => `/subjects/${idOf(d)}`, 'subject', 'subjects.archive')],
  },
};

const grading: ResourceScreen = {
  kind: 'resource', id: 'grading-schemes', title: 'Grading schemes', icon: 'ribbon-outline', blurb: 'Grade bands and pass percentage', permission: 'grading.read',
  list: { path: '/grading-schemes', searchable: false, filters: [STATUS(['active', 'archived'])], row: { title: (r) => r?.name ?? guessTitle(r), subtitle: (r) => `Pass at ${r?.passPercentage}% · ${(r?.bands ?? []).length} bands`, badge: (r) => (r?.isDefault ? { text: 'Default', tone: 'info' } : r?.status === 'archived' ? badge(r.status) : undefined) } },
  create: { path: '/grading-schemes', permission: 'grading.manage', form: { title: 'New grading scheme', fields: gradingFields(), check: gradingCheck } },
  detail: {
    path: (id) => `/grading-schemes/${id}`, fromList: true, select: (d) => d, title: (d) => d?.name ?? 'Grading scheme', badge: (d) => (d?.isDefault ? { text: 'Default', tone: 'info' } : badge(d?.status)),
    sections: [
      { fields: [{ label: 'Pass percentage', value: (d) => `${d?.passPercentage}%` }, { label: 'Default scheme', value: (d) => !!d?.isDefault, format: 'bool' }, { label: 'Bands cover 0-100', value: (d) => bandProblems((d?.bands ?? []).map((b: any) => ({ grade: b.grade, minPercent: b.minPercent, maxPercent: b.maxPercent }))).length === 0, format: 'bool' }] },
      { title: 'Bands', fields: [{ label: 'Grade bands', value: (d) => (d?.bands ?? []).map((b: any) => `${b.grade}: ${b.minPercent} to ${b.maxPercent}%${b.gradePoint === null || b.gradePoint === undefined ? '' : ` (${b.gradePoint} points)`}`), format: 'list' }] },
    ],
    edit: { permission: 'grading.manage', path: (d) => `/grading-schemes/${idOf(d)}`, form: { title: 'Edit grading scheme', fields: gradingFields(), initial: gradingToForm, check: gradingCheck } },
    actions: [{ key: 'delete', label: 'Delete scheme', method: 'DELETE', path: (d) => `/grading-schemes/${idOf(d)}`, permission: 'grading.manage', tone: 'danger', confirm: 'Delete this grading scheme? The server refuses if exams already use it.', after: 'back' }],
  },
};

const academics: ModuleDef = {
  key: 'academics', title: 'Academics', icon: 'library-outline', blurb: 'Timetable and school calendar.',
  screens: [sessions, calendar, workingDays, classes, sections, subjects, grading,
    { kind: 'custom', id: 'class-defaults', title: 'Set up Class 1 to 12', icon: 'flash-outline', blurb: 'Create any missing standard classes in one step', permission: 'classes.create', component: ClassDefaultsScreen }],
};

// ------------------------------------------------------------------ announcements
/** The whole audience is replaced on edit, so classes are always sent (an empty list clears them) and sections set elsewhere are kept. */
export const audienceToBody = (b: any, item?: any) => ({ ...b, audience: { groups: b?.audience?.groups ?? [], classIds: b?.audience?.classIds ?? [], ...((item?.audience?.sectionIds ?? []).length ? { sectionIds: item.audience.sectionIds.map(String) } : {}) } });
const announcementFields = (): FieldDef[] => [
  { kind: 'text', name: 'title', label: 'Title', required: true, minLength: 3, maxLength: 150 },
  { kind: 'textarea', name: 'body', label: 'Message', required: true, minLength: 3, maxLength: 5000 },
  { kind: 'multiselect', name: 'audience.groups', label: 'Who should see it?', options: opts(AUDIENCE_GROUPS), help: 'Choose at least one group.' },
  { kind: 'lookupMulti', name: 'audience.classIds', label: 'Only these classes (optional, up to 14)', source: classSource },
];
const announcements: ModuleDef = {
  key: 'announcements', title: 'Announcements', icon: 'megaphone-outline', blurb: 'Write, schedule and publish notices.', featured: true,
  screens: [{
    kind: 'resource', id: 'announcements', title: 'Announcements', icon: 'megaphone-outline', permission: 'announcements.read',
    list: { path: '/announcements', searchable: true, filters: [STATUS(['draft', 'scheduled', 'publishing', 'published', 'archived'])], row: { title: (r) => r?.title ?? guessTitle(r), subtitle: (r) => (r?.status === 'scheduled' ? `Goes out ${r?.publishAt ? new Date(r.publishAt).toLocaleString() : ''}` : (r?.audience?.groups ?? []).map(humanize).join(', ')), badge: (r) => badge(r?.status) } },
    create: { path: '/announcements', permission: 'announcements.create', form: { title: 'New announcement', fields: announcementFields(), check: audienceCheck, toBody: audienceToBody, submitLabel: 'Save as draft' } },
    detail: {
      path: (id) => `/announcements/${id}`, select: (d) => d?.announcement ?? d, title: (d) => d?.title ?? 'Announcement', badge: (d) => badge(d?.status),
      sections: [
        { fields: [{ label: 'Message', value: (d) => d?.body }, { label: 'For', value: (d) => (d?.audience?.groups ?? []).map(humanize), format: 'list' }, { label: 'Classes chosen', value: (d) => (d?.audience?.classIds ?? []).length || 'All' }, { label: 'Status', value: (d) => d?.status, format: 'status' }, { label: 'Goes out at', value: (d) => d?.publishAt, format: 'datetime' }, { label: 'Published', value: (d) => d?.publishedAt, format: 'datetime' }, { label: 'People reached', value: (d) => d?.recipientCount }] },
      ],
      edit: { permission: 'announcements.create', path: (d) => `/announcements/${idOf(d)}`, form: { title: 'Edit announcement', fields: announcementFields(), check: audienceCheck, toBody: audienceToBody, initial: (d) => ({ title: d?.title, body: d?.body, 'audience.groups': d?.audience?.groups ?? [], 'audience.classIds': d?.audience?.classIds ?? [] }) } },
      actions: [
        { key: 'schedule', label: 'Schedule', method: 'POST', path: (d) => `/announcements/${idOf(d)}/schedule`, permission: 'announcements.publish', when: (d) => d?.status === 'draft' || d?.status === 'scheduled', form: { title: 'Schedule', submitLabel: 'Schedule', fields: [{ kind: 'datetime', name: 'publishAt', label: 'Send at (YYYY-MM-DD HH:mm, school time of this phone)', required: true }] } },
        { key: 'publish', label: 'Publish now', method: 'POST', path: (d) => `/announcements/${idOf(d)}/publish`, permission: 'announcements.publish', when: (d) => d?.status === 'draft' || d?.status === 'scheduled', confirm: 'Send this announcement to everyone in the audience now?' },
        { key: 'archive', label: 'Archive', method: 'POST', path: (d) => `/announcements/${idOf(d)}/archive`, permission: 'announcements.publish', tone: 'danger', when: (d) => d?.status === 'published' || d?.status === 'draft', confirm: 'Archive this announcement?' },
      ],
    },
  }],
};

// ------------------------------------------------------------------ audit log
const audit: ModuleDef = {
  key: 'audit', title: 'Audit log', icon: 'shield-checkmark-outline', blurb: 'Who did what, and when.',
  screens: [{
    kind: 'resource', id: 'audit-logs', title: 'Activity log', icon: 'list-outline', permission: 'audit_logs.read',
    list: {
      path: '/audit-logs', searchable: false,
      filters: [{ kind: 'text', name: 'action', label: 'Action contains (e.g. users.disable)', maxLength: 80 }, { kind: 'text', name: 'resourceType', label: 'Kind of record', maxLength: 50 }, { kind: 'select', name: 'result', label: 'Result', options: opts(['success', 'failure', 'denied']) }, { kind: 'date', name: 'from', label: 'From' }, { kind: 'date', name: 'to', label: 'To' }],
      row: { title: (r) => r?.action ?? guessTitle(r), subtitle: (r) => [r?.resourceType, r?.resourceId].filter(Boolean).join(' · '), meta: (r) => (r?.createdAt ? new Date(r.createdAt).toLocaleString() : undefined), badge: (r) => (r?.result && r.result !== 'success' ? { text: humanize(String(r.result)), tone: 'danger' } : undefined) },
    },
    detail: { path: (id) => `/audit-logs/${id}`, fromList: true, select: (d) => d, title: (d) => d?.action ?? 'Entry', sections: [{ fields: [{ label: 'When', value: (d) => d?.createdAt, format: 'datetime' }, { label: 'Result', value: (d) => d?.result }, { label: 'Done by (user id)', value: (d) => d?.actorId }, { label: 'Reason', value: (d) => d?.reason }, { label: 'Request id', value: (d) => d?.requestId }, { label: 'Kind of record', value: (d) => d?.resourceType }, { label: 'Record id', value: (d) => d?.resourceId }, { label: 'Details', value: (d) => (d?.changes ? JSON.stringify(d.changes) : undefined) }] }] },
  }],
};

// ------------------------------------------------------------------ reports, exports, imports
const tallyRows = (o: any) => Object.entries(o ?? {}).map(([k, n]) => ({ label: humanize(k), n }));
const reports: ModuleDef = {
  key: 'reports', title: 'Reports & exports', icon: 'bar-chart-outline', blurb: 'School-wide figures and downloadable files.', featured: true,
  screens: [
    { kind: 'report', id: 'overview', title: 'Today at a glance', icon: 'speedometer-outline', permission: 'reports.read', path: '/reports/overview', summary: (d) => Object.entries(d?.cards ?? {}).map(([k, v]) => ({ label: humanize(k), value: v, format: 'number' as const })), note: 'Only the areas you can see school-wide are shown.' },
    { kind: 'report', id: 'students', title: 'Students by status, gender and class', icon: 'people-outline', permission: 'reports.read', path: '/reports/students',
      tables: [{ title: 'By status', rows: (d) => tallyRows(d?.byStatus), columns: [{ label: 'Status', value: (r) => r.label }, { label: 'Students', value: (r) => r.n, format: 'number' }] }, { title: 'Active students by gender', rows: (d) => tallyRows(d?.activeByGender), columns: [{ label: 'Gender', value: (r) => r.label }, { label: 'Students', value: (r) => r.n, format: 'number' }] }, { title: 'Active students by class', rows: (d) => d?.activeByClass ?? [], columns: [{ label: 'Class', value: (r) => r.className }, { label: 'Students', value: (r) => r.students, format: 'number' }] }] },
    { kind: 'report', id: 'staff', title: 'Staff by status, type and department', icon: 'briefcase-outline', permission: 'reports.read', path: '/reports/staff',
      tables: [{ title: 'By status', rows: (d) => tallyRows(d?.byStatus), columns: [{ label: 'Status', value: (r) => r.label }, { label: 'Staff', value: (r) => r.n, format: 'number' }] }, { title: 'Active staff by employment type', rows: (d) => tallyRows(d?.activeByEmploymentType), columns: [{ label: 'Type', value: (r) => r.label }, { label: 'Staff', value: (r) => r.n, format: 'number' }] }, { title: 'Active staff by department', rows: (d) => d?.activeByDepartment ?? [], columns: [{ label: 'Department', value: (r) => r.department }, { label: 'Staff', value: (r) => r.staff, format: 'number' }] }] },
    { kind: 'report', id: 'attendance-summary', title: 'Attendance by class', icon: 'checkmark-done-outline', permission: 'reports.read', path: '/reports/attendance/summary', manual: true,
      params: [{ kind: 'date', name: 'from', label: 'From', required: true, default: 'today' }, { kind: 'date', name: 'to', label: 'To', required: true, default: 'today' }, { kind: 'lookup', name: 'classId', label: 'Class (optional)', source: classSource }],
      note: 'Only submitted or locked registers count. The range can be at most 366 days.',
      summary: (d) => [{ label: 'School attendance %', value: d?.school?.percentage ?? '—', format: 'text' }, { label: 'Days counted', value: d?.school?.countedDays ?? 0, format: 'number' }],
      tables: [{ title: 'Classes', rows: (d) => d?.classes ?? [], columns: [{ label: 'Class', value: (r) => r.className }, { label: 'Present', value: (r) => r.present, format: 'number' }, { label: 'Late', value: (r) => r.late, format: 'number' }, { label: 'Absent', value: (r) => r.absent, format: 'number' }, { label: '%', value: (r) => r.percentage ?? '—' }] }] },
    { kind: 'report', id: 'attendance-low', title: 'Low attendance', icon: 'alert-circle-outline', permission: 'reports.read', path: '/reports/attendance/low', manual: true,
      params: [{ kind: 'date', name: 'from', label: 'From', required: true, default: 'today' }, { kind: 'date', name: 'to', label: 'To', required: true, default: 'today' }, { kind: 'lookup', name: 'classId', label: 'Class (optional)', source: classSource }, { kind: 'number', name: 'threshold', label: 'Below % (1-100)', min: 1, max: 100 }, { kind: 'integer', name: 'minDays', label: 'At least this many counted days', min: 1, max: 366 }],
      note: 'Needs attendance and student access. Students with too few counted days are left out, not flagged.',
      summary: (d) => [{ label: 'Students flagged', value: d?.flagged ?? 0, format: 'number' }, { label: 'Students checked', value: d?.studentsChecked ?? 0, format: 'number' }, { label: 'Below %', value: d?.threshold ?? '—', format: 'text' }],
      tables: [{ title: 'Students', rows: (d) => d?.students ?? [], columns: [{ label: 'Student', value: (r) => r.name ?? '—' }, { label: 'Admission no.', value: (r) => r.admissionNumber ?? '—' }, { label: 'Days', value: (r) => r.countedDays, format: 'number' }, { label: '%', value: (r) => r.percentage ?? '—' }] }] },
    { kind: 'custom', id: 'exam-analysis', title: 'Exam results analysis', icon: 'analytics-outline', blurb: 'Pass rates by class, section and subject', permission: 'reports.read', component: ExamAnalysisScreen },
    { kind: 'custom', id: 'exports', title: 'Downloads (exports)', icon: 'download-outline', blurb: 'Create CSV, Excel or PDF files', anyPermission: ['exports.read', 'exports.create'], component: ExportsScreen },
  ],
};

const imports: ModuleDef = {
  key: 'imports', title: 'Bulk import', icon: 'cloud-upload-outline', blurb: 'Add many records from a CSV file.',
  screens: [
    { kind: 'custom', id: 'template', title: 'File layout', icon: 'document-text-outline', blurb: 'The columns each CSV file needs', permission: 'imports.create', component: ImportTemplateScreen },
    {
      kind: 'resource', id: 'imports', title: 'My imports', icon: 'cloud-upload-outline', permission: 'imports.read',
      list: { path: '/imports', searchable: false, filters: [STATUS(['uploaded', 'ready', 'processing', 'completed', 'failed', 'cancelled'])], row: { title: (r) => `${humanize(r?.importType ?? 'Import')}${r?.originalName ? ` · ${r.originalName}` : ''}`, subtitle: (r) => (r?.totalRows ? `${r.totalRows} rows${r?.errorCount ? `, ${r.errorCount} problems` : ''}` : undefined), badge: (r) => badge(r?.status) } },
      create: { path: '/imports', permission: 'imports.create', form: { title: 'Upload a CSV file', submitLabel: 'Upload', multipart: true, fields: [{ kind: 'select', name: 'importType', label: 'What is in the file?', required: true, options: importTypeOptions() }, { kind: 'file', name: 'file', label: 'CSV file (up to 2 MB)', required: true, accept: 'any' }] } },
      detail: {
        path: (id) => `/imports/${id}`, select: (d) => d?.import ?? d, title: (d) => humanize(d?.importType ?? 'Import'), subtitle: (d) => d?.originalName, badge: (d) => badge(d?.status),
        sections: [
          { fields: [{ label: 'Rows in the file', value: (d) => d?.totalRows }, { label: 'Problems found', value: (d) => d?.errorCount }, { label: 'Added', value: (d) => d?.result?.created }, { label: 'Skipped (already there)', value: (d) => d?.result?.skipped }, { label: 'Checked', value: (d) => d?.validatedAt, format: 'datetime' }, { label: 'Finished', value: (d) => d?.completedAt, format: 'datetime' }, { label: 'Note', value: (d) => d?.failureReason }] },
          { title: 'Problems to fix in the file', fields: [{ label: 'Details', value: (d) => importProblemsText(d?.rowErrors) || undefined }] },
        ],
        actions: [
          { key: 'validate', label: 'Check the file', method: 'POST', path: (d) => `/imports/${idOf(d)}/validate`, permission: 'imports.validate', when: (d) => ['uploaded', 'failed', 'ready'].includes(d?.status) },
          { key: 'commit', label: 'Add the records', method: 'POST', path: (d) => `/imports/${idOf(d)}/commit`, permission: 'imports.commit', when: (d) => d?.status === 'ready', confirm: 'Add these records now? An import only adds new records and never changes existing ones.' },
          { key: 'cancel', label: 'Cancel import', method: 'POST', path: (d) => `/imports/${idOf(d)}/cancel`, permission: 'imports.create', tone: 'danger', when: (d) => ['uploaded', 'ready', 'failed'].includes(d?.status), confirm: 'Cancel this import? Nothing is added.' },
        ],
      },
    },
  ],
};

export const modules: ModuleDef[] = [administration, academics, announcements, audit, reports, imports];
