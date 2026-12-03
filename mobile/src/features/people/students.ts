import type { ActionDef, FieldDef, ModuleDef } from '../../engine/types';
import { opts } from '../../engine/types';
import { formatDate, humanize, statusTone } from '../../lib/format';
import { academicSessionSource, classSource, sectionSource } from '../../lib/sources';

const badge = (s: any) => (s ? { text: humanize(String(s)), tone: statusTone(s) } : undefined);
const idOf = (d: any) => d?._id ?? d?.id;
export const fullName = (d: any) => [d?.firstName, d?.middleName, d?.lastName].filter(Boolean).join(' ') || 'Student';
const day = (v: any) => (v ? String(v).slice(0, 10) : '');
const GENDERS = opts(['male', 'female', 'other']);
const BLOOD = opts(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']);
const RELATIONSHIPS = opts(['father', 'mother', 'guardian', 'grandparent', 'sibling', 'other']);
const reason = (label = 'Reason'): FieldDef => ({ kind: 'textarea', name: 'reason', label, required: true, minLength: 3, maxLength: 500 });

const addressFields: FieldDef[] = [
  { kind: 'text', name: 'address.line1', label: 'Address line 1', maxLength: 200 }, { kind: 'text', name: 'address.line2', label: 'Address line 2', maxLength: 200 },
  { kind: 'text', name: 'address.city', label: 'City', maxLength: 80 }, { kind: 'text', name: 'address.state', label: 'State', maxLength: 80 },
  { kind: 'text', name: 'address.pincode', label: 'PIN code', maxLength: 6 },
];

const profileFields = (): FieldDef[] => [
  { kind: 'text', name: 'firstName', label: 'First name', required: true, maxLength: 60 },
  { kind: 'text', name: 'middleName', label: 'Middle name', maxLength: 60 },
  { kind: 'text', name: 'lastName', label: 'Last name', required: true, maxLength: 60 },
  { kind: 'date', name: 'dateOfBirth', label: 'Date of birth (YYYY-MM-DD)', required: true },
  { kind: 'select', name: 'gender', label: 'Gender', required: true, options: GENDERS },
  { kind: 'select', name: 'bloodGroup', label: 'Blood group', options: BLOOD },
  { kind: 'phone', name: 'contact.phone', label: 'Phone' }, { kind: 'email', name: 'contact.email', label: 'Email' },
  ...addressFields,
];

const createFields: FieldDef[] = [
  ...profileFields(),
  { kind: 'lookup', name: 'enrollment.academicSessionId', label: 'Enrol now: academic session', source: academicSessionSource, help: 'Optional. To enrol now, choose session, class and section.' },
  { kind: 'lookup', name: 'enrollment.classId', label: 'Enrol now: class', source: classSource },
  { kind: 'lookup', name: 'enrollment.sectionId', label: 'Enrol now: section', source: sectionSource },
  { kind: 'switch', name: 'confirmNewIdentity', label: 'This is a different person', help: 'Turn on only if the server warns that a student with the same name and date of birth exists.' },
];

/** Enrolment needs all three parts: a partly filled one would be refused, so it is dropped. */
export function studentCreateBody(body: any) {
  const e = body?.enrollment;
  if (e && !(e.academicSessionId && e.classId && e.sectionId)) { const { enrollment: _drop, ...rest } = body; return rest; }
  return body;
}

export const studentEditInitial = (d: any) => ({ ...d, dateOfBirth: day(d?.dateOfBirth) });

export function promoteBody(v: Record<string, any>) {
  if (v.outcome === 'graduated') return { outcome: 'graduated' };
  return v;
}

export function transferBody(body: any) {
  if (body?.type === 'school_exit') { const { toSectionId: _s, rollNumber: _r, ...rest } = body; return rest; }
  const { dateOfLeaving: _d, tcNumber: _t, destinationSchool: _x, ...rest } = body ?? {};
  return rest;
}

const studentActions: ActionDef[] = [
  { key: 'enrol', label: 'Enrol in a class', method: 'POST', path: (d) => `/students/${idOf(d)}/enrollments`, permission: 'students.update', tone: 'secondary', when: (d) => d?.status === 'active' && !d?.current?.sectionId,
    form: { title: 'Enrol in a class', fields: [{ kind: 'lookup', name: 'academicSessionId', label: 'Academic session', required: true, source: academicSessionSource }, { kind: 'lookup', name: 'classId', label: 'Class', required: true, source: classSource }, { kind: 'lookup', name: 'sectionId', label: 'Section', required: true, source: sectionSource }, { kind: 'text', name: 'rollNumber', label: 'Roll number', maxLength: 10 }] } },
  { key: 'promote', label: 'Promote / repeat / graduate', method: 'POST', path: (d) => `/students/${idOf(d)}/promotions`, permission: 'students.promote', tone: 'secondary', when: (d) => d?.status === 'active' && !!d?.current?.sectionId,
    form: { title: 'End of year outcome', toBody: (b) => promoteBody(b), fields: [
      { kind: 'select', name: 'outcome', label: 'Outcome', required: true, options: opts(['promoted', 'repeated', 'graduated']) },
      { kind: 'lookup', name: 'toAcademicSessionId', label: 'Next academic session', source: academicSessionSource, required: true, showWhen: (v) => v.outcome !== 'graduated' },
      { kind: 'lookup', name: 'toClassId', label: 'Next class', source: classSource, required: true, showWhen: (v) => v.outcome !== 'graduated' },
      { kind: 'lookup', name: 'toSectionId', label: 'Next section', source: sectionSource, required: true, showWhen: (v) => v.outcome !== 'graduated' },
      { kind: 'text', name: 'rollNumber', label: 'Roll number', maxLength: 10, showWhen: (v) => v.outcome !== 'graduated' },
    ] } },
  { key: 'transfer', label: 'Change section / leave school', method: 'POST', path: (d) => `/students/${idOf(d)}/transfers`, permission: 'students.transfer', tone: 'secondary', when: (d) => d?.status === 'active',
    form: { title: 'Transfer', toBody: (b) => transferBody(b), fields: [
      { kind: 'select', name: 'type', label: 'Type', required: true, options: [{ value: 'section_change', label: 'Change section' }, { value: 'school_exit', label: 'Leaving the school (transfer certificate)' }] },
      { kind: 'lookup', name: 'toSectionId', label: 'New section', source: sectionSource, required: true, showWhen: (v) => v.type === 'section_change' },
      { kind: 'text', name: 'rollNumber', label: 'Roll number', maxLength: 10, showWhen: (v) => v.type === 'section_change' },
      { kind: 'date', name: 'dateOfLeaving', label: 'Date of leaving', required: true, showWhen: (v) => v.type === 'school_exit' },
      { kind: 'text', name: 'tcNumber', label: 'TC number', maxLength: 40, showWhen: (v) => v.type === 'school_exit' },
      { kind: 'text', name: 'destinationSchool', label: 'Destination school', maxLength: 150, showWhen: (v) => v.type === 'school_exit' },
      { kind: 'textarea', name: 'reason', label: 'Reason (required when leaving)', minLength: 3, maxLength: 500, showWhen: (v) => !!v.type },
    ] } },
  { key: 'withdraw', label: 'Withdraw student', method: 'POST', path: (d) => `/students/${idOf(d)}/withdraw`, permission: 'students.withdraw', tone: 'danger', when: (d) => d?.status === 'active',
    form: { title: 'Withdraw student', submitLabel: 'Withdraw', fields: [{ kind: 'date', name: 'effectiveDate', label: 'Effective date', required: true, default: 'today' }, reason()] } },
  { key: 'medical', label: 'Set medical alert', method: 'PUT', path: (d) => `/students/${idOf(d)}/medical`, permission: 'students.medical.update', tone: 'secondary',
    form: { title: 'Medical alert', fields: [{ kind: 'select', name: 'severity', label: 'Severity', required: true, options: opts(['info', 'important', 'critical']) }, { kind: 'textarea', name: 'note', label: 'Note (visible only to people with medical access)', required: true, maxLength: 1000 }] } },
  { key: 'archive', label: 'Archive student', method: 'DELETE', path: (d) => `/students/${idOf(d)}`, permission: 'students.archive', tone: 'danger', when: (d) => d?.status !== 'archived', confirm: 'Archive this student? Archived students become read-only.', after: 'back' },
];

export const students: ModuleDef = {
  key: 'students', title: 'Students', icon: 'school-outline', blurb: 'Student records, guardians and class changes.', featured: true,
  screens: [
    {
      kind: 'resource', id: 'students', title: 'Students', icon: 'people-outline', permission: 'students.read',
      list: {
        path: '/students', searchable: true,
        filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'withdrawn', 'transferred', 'graduated', 'archived']) }, { kind: 'lookup', name: 'classId', label: 'Class', source: classSource }, { kind: 'lookup', name: 'sectionId', label: 'Section', source: sectionSource }],
        row: { title: fullName, subtitle: (r) => r?.admissionNumber, meta: (r) => (r?.dateOfBirth ? `Born ${formatDate(r.dateOfBirth)}` : undefined), badge: (r) => badge(r?.status) },
      },
      create: { path: '/students', permission: 'students.create', label: 'New student', form: { title: 'New student', toBody: studentCreateBody, fields: createFields } },
      detail: {
        path: (id) => `/students/${id}`, select: (d) => d?.student ?? d, title: fullName, subtitle: (d) => d?.admissionNumber, badge: (d) => badge(d?.status),
        sections: [
          { fields: [{ label: 'Date of birth', value: (d) => d?.dateOfBirth, format: 'date' }, { label: 'Gender', value: (d) => humanize(d?.gender ?? '') }, { label: 'Blood group', value: (d) => d?.bloodGroup }, { label: 'Admitted', value: (d) => d?.admissionDate, format: 'date' }, { label: 'Phone', value: (d) => d?.contact?.phone }, { label: 'Email', value: (d) => d?.contact?.email }, { label: 'Address', value: (d) => [d?.address?.line1, d?.address?.line2, d?.address?.city, d?.address?.state, d?.address?.pincode].filter(Boolean).join(', ') }] },
          { title: 'Leaving', fields: [{ label: 'Date', value: (d) => d?.exit?.date, format: 'date' }, { label: 'Reason', value: (d) => d?.exit?.reason }, { label: 'TC number', value: (d) => d?.exit?.tcNumber }, { label: 'Destination', value: (d) => d?.exit?.destinationSchool }] },
        ],
        edit: { permission: 'students.update', path: (d) => `/students/${idOf(d)}`, form: { title: 'Edit student', fields: profileFields(), initial: studentEditInitial } },
        actions: studentActions,
        related: [
          { title: 'Guardians', permission: 'guardians.read', list: { path: (c) => `/students/${c.item?._id ?? c.item?.id}/guardians`, unpaged: true, emptyText: 'No guardians linked', row: { title: (r) => [r?.guardian?.firstName, r?.guardian?.lastName].filter(Boolean).join(' ') || 'Guardian', subtitle: (r) => `${humanize(r?.link?.relationship ?? '')}${r?.link?.isPrimary ? ' · primary' : ''}`, meta: (r) => r?.guardian?.phone, badge: (r) => (r?.link?.verifiedAt ? { text: 'Verified', tone: 'success' } : undefined) } } },
          { title: 'Class history', permission: 'students.read', list: { path: (c) => `/students/${c.item?._id ?? c.item?.id}/enrollments`, unpaged: true, emptyText: 'Not enrolled yet', row: { title: (r) => r?.rollNumber ? `Roll ${r.rollNumber}` : 'Enrolment', subtitle: (r) => `${formatDate(r?.startDate ?? r?.createdAt)}${r?.endDate ? ` to ${formatDate(r.endDate)}` : ''}`, badge: (r) => badge(r?.status) } } },
          { title: 'Authorised pickup', permission: 'students.pickup.read', list: { path: (c) => `/students/${c.item?._id ?? c.item?.id}/pickup-authorizations`, unpaged: true, emptyText: 'No pickup people listed', row: { title: (r) => r?.name ?? 'Person', subtitle: (r) => humanize(r?.relationship ?? ''), meta: (r) => r?.phone } } },
        ],
      },
    },
    {
      kind: 'resource', id: 'guardians', title: 'Guardians', icon: 'people-circle-outline', permission: 'guardians.read',
      list: { path: '/guardians', searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'archived']) }], row: { title: (r) => [r?.firstName, r?.lastName].filter(Boolean).join(' ') || 'Guardian', subtitle: (r) => r?.phone, meta: (r) => r?.email, badge: (r) => badge(r?.status) } },
      create: { path: '/guardians', permission: 'guardians.create', form: { title: 'New guardian', fields: guardianFields() } },
      detail: {
        path: (id) => `/guardians/${id}`, select: (d) => d?.guardian ?? d, title: (d) => [d?.firstName, d?.lastName].filter(Boolean).join(' ') || 'Guardian', subtitle: (d) => d?.phone, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Phone', value: (d) => d?.phone }, { label: 'Email', value: (d) => d?.email }, { label: 'Occupation', value: (d) => d?.occupation }, { label: 'Address', value: (d) => [d?.address?.line1, d?.address?.city, d?.address?.state, d?.address?.pincode].filter(Boolean).join(', ') }] }],
        edit: { permission: 'guardians.update', path: (d) => `/guardians/${idOf(d)}`, form: { title: 'Edit guardian', fields: guardianFields(), initial: (d) => d } },
      },
    },
  ],
};

function guardianFields(): FieldDef[] {
  return [
    { kind: 'text', name: 'firstName', label: 'First name', required: true, maxLength: 60 }, { kind: 'text', name: 'lastName', label: 'Last name', maxLength: 60 },
    { kind: 'phone', name: 'phone', label: 'Phone', required: true }, { kind: 'email', name: 'email', label: 'Email' },
    { kind: 'text', name: 'occupation', label: 'Occupation', maxLength: 80 },
    ...addressFields,
  ];
}
export { RELATIONSHIPS };
