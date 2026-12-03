import type { ActionDef, FieldDef, LookupSource, ModuleDef } from '../../engine/types';
import { opts } from '../../engine/types';
import { formatDate, humanize, statusTone } from '../../lib/format';
import { staffSource } from '../../lib/sources';

const badge = (s: any) => (s ? { text: humanize(String(s)), tone: statusTone(s) } : undefined);
const idOf = (d: any) => d?._id ?? d?.id;
const day = (v: any) => (v ? String(v).slice(0, 10) : '');
const staffName = (d: any) => [d?.firstName, d?.lastName].filter(Boolean).join(' ') || 'Staff member';
const EMPLOYMENT = opts(['permanent', 'probationary', 'temporary', 'part_time', 'contract', 'outsourced', 'substitute']);
const STATUSES = ['active', 'suspended', 'resigned', 'terminated', 'exited'];
const JOB_CATEGORIES = ['teaching', 'administrative', 'finance', 'hr', 'transport', 'security', 'housekeeping', 'maintenance', 'library', 'canteen', 'health', 'it', 'support', 'other'];

export const jobRoleSource: LookupSource = { path: '/job-roles', query: { status: 'active' }, label: (r) => r?.name ?? 'Role' };
export const departmentSource: LookupSource = { path: '/departments', query: { status: 'active' }, label: (r) => r?.name ?? 'Department' };
export const locationSource: LookupSource = { path: '/locations', label: (r) => r?.name ?? 'Location' };

const profileFields = (create: boolean): FieldDef[] => [
  ...(create ? [{ kind: 'text', name: 'employeeCode', label: 'Employee code (optional, generated if blank)', pattern: '^[A-Za-z0-9_-]{2,20}$', patternMessage: 'Letters, digits, - and _ (2 to 20)', maxLength: 20 } as FieldDef] : []),
  { kind: 'text', name: 'firstName', label: 'First name', required: create, maxLength: 60 },
  { kind: 'text', name: 'lastName', label: 'Last name', required: create, maxLength: 60 },
  { kind: 'date', name: 'dateOfBirth', label: 'Date of birth (YYYY-MM-DD)' },
  { kind: 'select', name: 'gender', label: 'Gender', options: opts(['male', 'female', 'other']) },
  { kind: 'phone', name: 'contact.phone', label: 'Phone' }, { kind: 'email', name: 'contact.email', label: 'Email' },
  { kind: 'text', name: 'address.line1', label: 'Address line 1', maxLength: 200 }, { kind: 'text', name: 'address.line2', label: 'Address line 2', maxLength: 200 },
  { kind: 'text', name: 'address.city', label: 'City', maxLength: 80 }, { kind: 'text', name: 'address.state', label: 'State', maxLength: 80 }, { kind: 'text', name: 'address.pincode', label: 'PIN code', maxLength: 6 },
  { kind: 'lookup', name: 'jobRoleId', label: 'Job role', required: create, source: jobRoleSource },
  { kind: 'lookup', name: 'departmentId', label: 'Department', source: departmentSource },
  { kind: 'lookup', name: 'locationId', label: 'Location', source: locationSource },
  { kind: 'lookup', name: 'supervisorId', label: 'Reports to', source: staffSource },
  { kind: 'select', name: 'employmentType', label: 'Employment type', required: create, options: EMPLOYMENT },
  { kind: 'date', name: 'joiningDate', label: 'Joining date (YYYY-MM-DD)', required: create },
  { kind: 'date', name: 'probationEndDate', label: 'Probation ends (YYYY-MM-DD)' },
  { kind: 'lines', name: 'qualifications', label: 'Qualifications', itemLabel: 'Qualification', item: [{ kind: 'text', name: 'degree', label: 'Degree', required: true, minLength: 2, maxLength: 80 }, { kind: 'text', name: 'institution', label: 'Institution', maxLength: 120 }, { kind: 'integer', name: 'year', label: 'Year', min: 1960, max: 2100 }] },
  { kind: 'lines', name: 'emergencyContacts', label: 'Emergency contacts (up to 3)', itemLabel: 'Contact', item: [{ kind: 'text', name: 'name', label: 'Name', required: true, minLength: 2, maxLength: 80 }, { kind: 'text', name: 'relationship', label: 'Relationship', required: true, minLength: 2, maxLength: 40 }, { kind: 'phone', name: 'phone', label: 'Phone', required: true }] },
];

export const staffEditInitial = (d: any) => ({ ...d, dateOfBirth: day(d?.dateOfBirth), joiningDate: day(d?.joiningDate), probationEndDate: day(d?.probationEndDate), qualifications: (d?.qualifications ?? []).map((q: any) => ({ degree: q?.degree, institution: q?.institution, year: q?.year })), emergencyContacts: (d?.emergencyContacts ?? []).map((c: any) => ({ name: c?.name, relationship: c?.relationship, phone: c?.phone })) });

const staffActions: ActionDef[] = [
  { key: 'status', label: 'Change employment status', method: 'POST', path: (d) => `/staff/${idOf(d)}/status`, permission: 'staff.status.change', tone: 'secondary',
    form: { title: 'Change status', fields: [{ kind: 'select', name: 'status', label: 'New status', required: true, options: opts(STATUSES) }, { kind: 'date', name: 'effectiveDate', label: 'Effective date', required: true, default: 'today' }, { kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 3, maxLength: 500 }] } },
  { key: 'contract', label: 'Add contract', method: 'POST', path: (d) => `/staff/${idOf(d)}/contracts`, permission: 'staff.contracts.manage', tone: 'secondary',
    form: { title: 'New contract', fields: [{ kind: 'select', name: 'type', label: 'Type', required: true, options: opts(['permanent', 'probation', 'fixed_term', 'part_time', 'contract', 'outsourced', 'substitute']) }, { kind: 'date', name: 'startDate', label: 'Start date', required: true }, { kind: 'date', name: 'endDate', label: 'End date' }, { kind: 'textarea', name: 'terms', label: 'Terms', maxLength: 500 }, { kind: 'switch', name: 'supersedePrevious', label: 'Replaces the current contract' }] } },
  { key: 'credential', label: 'Add credential', method: 'POST', path: (d) => `/staff/${idOf(d)}/credentials`, permission: 'staff.credentials.manage', tone: 'secondary',
    form: { title: 'New credential', fields: [{ kind: 'select', name: 'type', label: 'Type', required: true, options: opts(['teaching_license', 'driving_license', 'first_aid', 'police_verification', 'qualification', 'training', 'other']) }, { kind: 'text', name: 'title', label: 'Title', required: true, minLength: 2, maxLength: 100 }, { kind: 'text', name: 'reference', label: 'Number / reference', maxLength: 40 }, { kind: 'text', name: 'issuer', label: 'Issued by', maxLength: 100 }, { kind: 'date', name: 'issuedOn', label: 'Issued on' }, { kind: 'date', name: 'expiresOn', label: 'Expires on' }] } },
  { key: 'salary', label: 'Set salary', method: 'PUT', path: (d) => `/staff/${idOf(d)}/salary`, permission: 'staff.salary.update', tone: 'secondary',
    form: { title: 'Set salary', fields: [{ kind: 'money', name: 'amountPaise', label: 'Monthly amount (₹)', required: true }, { kind: 'date', name: 'effectiveFrom', label: 'Effective from', required: true, default: 'today' }, { kind: 'text', name: 'reason', label: 'Reason', required: true, minLength: 3, maxLength: 200 }] } },
];

const listOf = (path: string, key: string, rowTitle: (r: any) => string, rowSub: (r: any) => string | undefined, perm: string) => ({ title: key, permission: perm, list: { path: (c: any) => `/staff/${c.item?._id ?? c.item?.id}/${path}`, unpaged: true as const, emptyText: 'Nothing recorded', row: { title: rowTitle, subtitle: rowSub, badge: (r: any) => badge(r?.status) } } });

export const staff: ModuleDef = {
  key: 'staff', title: 'Staff', icon: 'briefcase-outline', blurb: 'Staff records, contracts and credentials.', featured: true,
  screens: [
    {
      kind: 'resource', id: 'staff', title: 'Staff', icon: 'people-outline', permission: 'staff.read',
      list: { path: '/staff', searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(STATUSES) }, { kind: 'lookup', name: 'departmentId', label: 'Department', source: departmentSource }, { kind: 'lookup', name: 'jobRoleId', label: 'Job role', source: jobRoleSource }, { kind: 'select', name: 'employmentType', label: 'Employment type', options: EMPLOYMENT }], row: { title: staffName, subtitle: (r) => r?.employeeCode, meta: (r) => (r?.joiningDate ? `Joined ${formatDate(r.joiningDate)}` : undefined), badge: (r) => badge(r?.status) } },
      create: { path: '/staff', permission: 'staff.create', label: 'New staff', form: { title: 'New staff member', fields: profileFields(true) } },
      detail: {
        path: (id) => `/staff/${id}`, select: (d) => d?.staff ?? d, title: staffName, subtitle: (d) => d?.employeeCode, badge: (d) => badge(d?.status),
        sections: [
          { fields: [{ label: 'Employment type', value: (d) => humanize(d?.employmentType ?? '') }, { label: 'Joined', value: (d) => d?.joiningDate, format: 'date' }, { label: 'Probation ends', value: (d) => d?.probationEndDate, format: 'date' }, { label: 'Phone', value: (d) => d?.contact?.phone }, { label: 'Email', value: (d) => d?.contact?.email }, { label: 'Date of birth', value: (d) => d?.dateOfBirth, format: 'date' }] },
          { title: 'Qualifications', fields: [{ label: 'Degrees', format: 'list', value: (d) => (d?.qualifications ?? []).map((q: any) => `${q?.degree ?? ''}${q?.institution ? `, ${q.institution}` : ''}${q?.year ? ` (${q.year})` : ''}`) }] },
          { title: 'Emergency contacts', fields: [{ label: 'People', format: 'list', value: (d) => (d?.emergencyContacts ?? []).map((c: any) => `${c?.name} · ${humanize(c?.relationship ?? '')} · ${c?.phone}`) }] },
        ],
        edit: { permission: 'staff.update', path: (d) => `/staff/${idOf(d)}`, form: { title: 'Edit staff member', fields: profileFields(false), initial: staffEditInitial } },
        actions: staffActions,
        related: [
          listOf('contracts', 'Contracts', (r) => humanize(r?.type ?? 'Contract'), (r) => `${formatDate(r?.startDate)}${r?.endDate ? ` to ${formatDate(r.endDate)}` : ''}`, 'staff.contracts.read'),
          listOf('credentials', 'Credentials', (r) => r?.title ?? 'Credential', (r) => `${humanize(r?.type ?? '')}${r?.expiresOn ? ` · expires ${formatDate(r.expiresOn)}` : ''}`, 'staff.credentials.read'),
          listOf('status-history', 'Status history', (r) => `${humanize(r?.from ?? '')} → ${humanize(r?.to ?? '')}`, (r) => `${formatDate(r?.effectiveDate)} · ${r?.reason ?? ''}`, 'staff.read'),
        ],
      },
    },
    {
      kind: 'resource', id: 'expiring', title: 'Credentials expiring', icon: 'hourglass-outline', permission: 'staff.credentials.read',
      list: { path: '/staff/credentials/expiring', unpaged: true, emptyText: 'No credentials are about to expire', row: { title: (r) => r?.title ?? 'Credential', subtitle: (r) => humanize(r?.type ?? ''), meta: (r) => (r?.expiresOn ? `Expires ${formatDate(r.expiresOn)}` : undefined), badge: (r) => badge(r?.status) } },
    },
    {
      kind: 'resource', id: 'departments', title: 'Departments', icon: 'business-outline', permission: 'departments.read',
      list: { path: '/departments', searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'archived']) }], row: { title: (r) => r?.name ?? 'Department', subtitle: (r) => r?.code, badge: (r) => badge(r?.status) } },
      create: { path: '/departments', permission: 'departments.manage', form: { title: 'New department', fields: [{ kind: 'text', name: 'name', label: 'Name', required: true, minLength: 2, maxLength: 80 }, { kind: 'text', name: 'code', label: 'Code', required: true, pattern: '^[A-Za-z0-9_-]{2,20}$', patternMessage: 'Letters, digits, - and _ (2 to 20)', maxLength: 20 }, { kind: 'lookup', name: 'headStaffId', label: 'Head of department', source: staffSource }] } },
      detail: {
        path: (id) => `/departments/${id}`, fromList: true, select: (d) => d?.department ?? d, title: (d) => d?.name ?? 'Department', subtitle: (d) => d?.code, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Code', value: (d) => d?.code }] }],
        edit: { permission: 'departments.manage', path: (d) => `/departments/${idOf(d)}`, form: { title: 'Edit department', fields: [{ kind: 'text', name: 'name', label: 'Name', required: true, minLength: 2, maxLength: 80 }, { kind: 'lookup', name: 'headStaffId', label: 'Head of department', source: staffSource }], initial: (d) => d } },
      },
    },
    {
      kind: 'resource', id: 'job-roles', title: 'Job roles', icon: 'ribbon-outline', permission: 'job_roles.read',
      list: { path: '/job-roles', searchable: true, filters: [{ kind: 'select', name: 'category', label: 'Category', options: opts(JOB_CATEGORIES) }, { kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'archived']) }], row: { title: (r) => r?.name ?? 'Role', subtitle: (r) => `${humanize(r?.category ?? '')}${r?.canTeach ? ' · teaches' : ''}`, meta: (r) => r?.code, badge: (r) => badge(r?.status) } },
      create: { path: '/job-roles', permission: 'job_roles.manage', form: { title: 'New job role', fields: [{ kind: 'text', name: 'name', label: 'Name', required: true, minLength: 2, maxLength: 80 }, { kind: 'text', name: 'code', label: 'Code', required: true, pattern: '^[A-Za-z0-9_-]{2,30}$', patternMessage: 'Letters, digits, - and _ (2 to 30)', maxLength: 30 }, { kind: 'select', name: 'category', label: 'Category', required: true, options: opts(JOB_CATEGORIES) }, { kind: 'switch', name: 'canTeach', label: 'Can teach classes' }] } },
    },
    {
      kind: 'resource', id: 'assignments', title: 'Assignments', icon: 'swap-horizontal-outline', permission: 'staff.assignments.read',
      list: { path: '/staff-assignments', filters: [{ kind: 'lookup', name: 'staffId', label: 'Staff member', source: staffSource }, { kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'ended']) }, { kind: 'select', name: 'type', label: 'Type', options: opts(['department', 'location', 'duty', 'position']) }], row: { title: (r) => r?.title ?? 'Assignment', subtitle: (r) => humanize(r?.type ?? ''), meta: (r) => `From ${formatDate(r?.startDate)}${r?.endDate ? ` to ${formatDate(r.endDate)}` : ''}`, badge: (r) => badge(r?.status) } },
      create: { path: '/staff-assignments', permission: 'staff.assignments.manage', form: { title: 'New assignment', fields: [{ kind: 'lookup', name: 'staffId', label: 'Staff member', required: true, source: staffSource }, { kind: 'select', name: 'type', label: 'Type', required: true, options: opts(['department', 'location', 'duty', 'position']) }, { kind: 'text', name: 'title', label: 'Title', required: true, minLength: 2, maxLength: 100 }, { kind: 'lookup', name: 'departmentId', label: 'Department', source: departmentSource, required: true, showWhen: (v) => v.type === 'department' }, { kind: 'lookup', name: 'locationId', label: 'Location', source: locationSource, required: true, showWhen: (v) => v.type === 'location' }, { kind: 'date', name: 'startDate', label: 'Start date', required: true, default: 'today' }, { kind: 'textarea', name: 'notes', label: 'Notes', maxLength: 300 }] } },
      detail: {
        path: (id) => `/staff-assignments/${id}`, fromList: true, title: (d) => d?.title ?? 'Assignment', subtitle: (d) => humanize(d?.type ?? ''), badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Start', value: (d) => d?.startDate, format: 'date' }, { label: 'End', value: (d) => d?.endDate, format: 'date' }, { label: 'Notes', value: (d) => d?.notes }] }],
        actions: [{ key: 'end', label: 'End assignment', method: 'POST', path: (d) => `/staff-assignments/${idOf(d)}/end`, permission: 'staff.assignments.manage', tone: 'danger', when: (d) => d?.status === 'active', form: { title: 'End assignment', fields: [{ kind: 'date', name: 'endDate', label: 'End date', default: 'today' }] } }],
      },
    },
  ],
};
