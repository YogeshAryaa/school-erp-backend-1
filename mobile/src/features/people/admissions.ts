import type { ActionDef, FieldDef, ModuleDef } from '../../engine/types';
import { opts } from '../../engine/types';
import { formatDate, humanize, statusTone } from '../../lib/format';
import { academicSessionSource, classSource, sectionSource } from '../../lib/sources';
import { staffSource } from '../../lib/sources';

const badge = (s: any) => (s ? { text: humanize(String(s)), tone: statusTone(s) } : undefined);
const idOf = (d: any) => d?._id ?? d?.id;
const RELATIONSHIPS = opts(['father', 'mother', 'guardian', 'grandparent', 'sibling', 'other']);
const GENDERS = opts(['male', 'female', 'other']);
const applicantName = (d: any) => [d?.applicant?.firstName, d?.applicant?.lastName].filter(Boolean).join(' ') || 'Applicant';

const guardianLine: FieldDef[] = [
  { kind: 'text', name: 'firstName', label: 'First name', required: true, maxLength: 60 }, { kind: 'text', name: 'lastName', label: 'Last name', maxLength: 60 },
  { kind: 'select', name: 'relationship', label: 'Relationship', required: true, options: RELATIONSHIPS },
  { kind: 'phone', name: 'phone', label: 'Phone', required: true }, { kind: 'email', name: 'email', label: 'Email' },
  { kind: 'switch', name: 'isPrimary', label: 'Primary contact' },
];

/** Application form. `create` adds the session; both share the applicant and guardian parts. */
export const applicationFields = (create: boolean): FieldDef[] => [
  ...(create ? [{ kind: 'lookup', name: 'academicSessionId', label: 'Academic session', required: true, source: academicSessionSource } as FieldDef] : []),
  { kind: 'lookup', name: 'requestedClassId', label: 'Class applied for', required: create, source: classSource },
  { kind: 'text', name: 'applicant.firstName', label: 'Applicant first name', required: create, maxLength: 60 },
  { kind: 'text', name: 'applicant.lastName', label: 'Applicant last name', required: create, maxLength: 60 },
  { kind: 'date', name: 'applicant.dateOfBirth', label: 'Date of birth (YYYY-MM-DD)', required: create },
  { kind: 'select', name: 'applicant.gender', label: 'Gender', required: create, options: GENDERS },
  { kind: 'lines', name: 'guardians', label: 'Parents / guardians (up to 4)', itemLabel: 'Guardian', minItems: 1, item: guardianLine, required: create },
  { kind: 'text', name: 'previousSchool', label: 'Previous school', maxLength: 150 },
];

export const applicationInitial = (d: any) => ({ ...d, applicant: { ...(d?.applicant ?? {}), dateOfBirth: String(d?.applicant?.dateOfBirth ?? '').slice(0, 10) }, guardians: (d?.guardians ?? []).map((g: any) => ({ firstName: g?.firstName, lastName: g?.lastName, relationship: g?.relationship, phone: g?.phone, email: g?.email, isPrimary: !!g?.isPrimary })) });

/** Comma/space separated document codes -> the lowercase codes the API wants. */
export const parseDocCodes = (text: string): string[] => String(text ?? '').split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);

const enquiryFields = (create: boolean): FieldDef[] => [
  { kind: 'text', name: 'parentName', label: 'Parent name', required: create, minLength: 2, maxLength: 100 },
  { kind: 'phone', name: 'phone', label: 'Phone', required: create }, { kind: 'email', name: 'email', label: 'Email' },
  ...(create ? [{ kind: 'text', name: 'childName', label: 'Child name', required: true, minLength: 2, maxLength: 100 } as FieldDef, { kind: 'date', name: 'childDob', label: 'Child date of birth (YYYY-MM-DD)' } as FieldDef, { kind: 'select', name: 'source', label: 'Source', options: opts(['walk_in', 'phone', 'website', 'referral', 'campaign', 'other']) } as FieldDef] : []),
  { kind: 'lookup', name: 'classApplyingForId', label: 'Class applying for', source: classSource },
  { kind: 'lookup', name: 'assignedTo', label: 'Assigned to (user)', source: { ...staffSource, path: '/users', query: { status: 'active' }, label: (r: any) => r?.name ?? r?.email ?? 'User' } },
  { kind: 'textarea', name: 'notes', label: 'Notes', maxLength: 1000 },
];

const appActions: ActionDef[] = [
  { key: 'review', label: 'Start review', method: 'POST', path: (d) => `/admissions/${idOf(d)}/review`, permission: 'admissions.review', when: (d) => d?.status === 'submitted' },
  { key: 'docs', label: 'Request documents', method: 'POST', path: (d) => `/admissions/${idOf(d)}/request-documents`, permission: 'admissions.review', tone: 'secondary', when: (d) => ['submitted', 'under_review', 'documents_requested'].includes(d?.status),
    form: { title: 'Request documents', fields: [{ kind: 'text', name: 'codes', label: 'Document codes', required: true, help: 'Separate with commas, e.g. birth_certificate, transfer_certificate' }, { kind: 'textarea', name: 'message', label: 'Message to the family', required: true, minLength: 3, maxLength: 500 }], toBody: (b) => ({ ...b, codes: parseDocCodes(b.codes) }) } },
  { key: 'accept', label: 'Accept', method: 'POST', path: (d) => `/admissions/${idOf(d)}/accept`, permission: 'admissions.accept', when: (d) => d?.status === 'under_review', confirm: 'Accept this application? Mandatory documents must be verified first.' },
  { key: 'enroll', label: 'Enrol as student', method: 'POST', path: (d) => `/admissions/${idOf(d)}/enroll`, permission: 'admissions.enroll', when: (d) => d?.status === 'accepted',
    form: { title: 'Enrol as student', fields: [{ kind: 'lookup', name: 'sectionId', label: 'Section', required: true, source: sectionSource }, { kind: 'text', name: 'rollNumber', label: 'Roll number', maxLength: 10 }, { kind: 'switch', name: 'confirmNewIdentity', label: 'This is a different person', help: 'Only if the server warns about a possible duplicate.' }] } },
  { key: 'reject', label: 'Reject', method: 'POST', path: (d) => `/admissions/${idOf(d)}/reject`, permission: 'admissions.reject', tone: 'danger', when: (d) => ['submitted', 'under_review', 'documents_requested', 'accepted'].includes(d?.status),
    form: { title: 'Reject application', submitLabel: 'Reject', fields: [{ kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 3, maxLength: 500 }] } },
  { key: 'withdraw', label: 'Withdraw', method: 'POST', path: (d) => `/admissions/${idOf(d)}/withdraw`, permission: 'admissions.update', tone: 'danger', when: (d) => ['submitted', 'under_review', 'documents_requested', 'accepted'].includes(d?.status),
    form: { title: 'Withdraw application', submitLabel: 'Withdraw', fields: [{ kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 3, maxLength: 500 }] } },
];

export const admissions: ModuleDef = {
  key: 'admissions', title: 'Admissions', icon: 'clipboard-outline', blurb: 'Enquiries, applications and enrolment.', featured: true,
  screens: [
    {
      kind: 'resource', id: 'applications', title: 'Applications', icon: 'document-text-outline', permission: 'admissions.read',
      list: { path: '/admissions', searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['submitted', 'under_review', 'documents_requested', 'accepted', 'enrolling', 'enrolled', 'rejected', 'withdrawn']) }, { kind: 'lookup', name: 'requestedClassId', label: 'Class', source: classSource }, { kind: 'lookup', name: 'academicSessionId', label: 'Session', source: academicSessionSource }], row: { title: applicantName, subtitle: (r) => r?.applicationNumber, meta: (r) => formatDate(r?.createdAt), badge: (r) => badge(r?.status) } },
      create: { path: '/admissions', permission: 'admissions.create', label: 'New application', form: { title: 'New application', fields: applicationFields(true) } },
      detail: {
        path: (id) => `/admissions/${id}`, select: (d) => ({ ...(d?.application ?? d), checklist: d?.checklist ?? [] }), title: applicantName, subtitle: (d) => d?.applicationNumber, badge: (d) => badge(d?.status),
        sections: [
          { fields: [{ label: 'Date of birth', value: (d) => d?.applicant?.dateOfBirth, format: 'date' }, { label: 'Gender', value: (d) => humanize(d?.applicant?.gender ?? '') }, { label: 'Previous school', value: (d) => d?.previousSchool }] },
          { title: 'Parents / guardians', fields: [{ label: 'People', format: 'list', value: (d) => (d?.guardians ?? []).map((g: any) => `${[g?.firstName, g?.lastName].filter(Boolean).join(' ')} · ${humanize(g?.relationship ?? '')} · ${g?.phone ?? ''}`) }] },
          { title: 'Documents checklist', fields: [{ label: 'Required', format: 'list', value: (d) => (d?.checklist ?? []).map((c: any) => `${c?.label ?? c?.code}: ${humanize(c?.status ?? '')}${c?.mandatory ? ' (required)' : ''}`) }] },
        ],
        edit: { permission: 'admissions.update', path: (d) => `/admissions/${idOf(d)}`, form: { title: 'Edit application', fields: applicationFields(false), initial: applicationInitial } },
        actions: appActions,
      },
    },
    {
      kind: 'resource', id: 'enquiries', title: 'Enquiries', icon: 'chatbubbles-outline', permission: 'admissions.enquiries.read',
      list: { path: '/admission-enquiries', searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['new', 'contacted', 'visit_scheduled', 'visited', 'application_started', 'converted', 'lost']) }], row: { title: (r) => r?.childName ?? 'Enquiry', subtitle: (r) => `${r?.parentName ?? ''} · ${r?.phone ?? ''}`, meta: (r) => r?.enquiryNumber, badge: (r) => badge(r?.status) } },
      create: { path: '/admission-enquiries', permission: 'admissions.enquiries.create', label: 'New enquiry', form: { title: 'New enquiry', fields: enquiryFields(true) } },
      detail: {
        path: (id) => `/admission-enquiries/${id}`, select: (d) => d?.enquiry ?? d, title: (d) => d?.childName ?? 'Enquiry', subtitle: (d) => d?.enquiryNumber, badge: (d) => badge(d?.status),
        sections: [
          { fields: [{ label: 'Parent', value: (d) => d?.parentName }, { label: 'Phone', value: (d) => d?.phone }, { label: 'Email', value: (d) => d?.email }, { label: 'Child date of birth', value: (d) => d?.childDob, format: 'date' }, { label: 'Source', value: (d) => humanize(d?.source ?? '') }, { label: 'Notes', value: (d) => d?.notes }, { label: 'Lost because', value: (d) => d?.lostReason }] },
          { title: 'Follow-ups', fields: [{ label: 'Scheduled', format: 'list', value: (d) => (d?.followUps ?? []).map((f: any) => `${formatDate(f?.dueAt)} · ${f?.note ?? ''}${f?.doneAt ? ' (done)' : ''}`) }] },
        ],
        edit: { permission: 'admissions.enquiries.update', path: (d) => `/admission-enquiries/${idOf(d)}`, form: { title: 'Edit enquiry', fields: enquiryFields(false), initial: (d) => d } },
        actions: [
          { key: 'status', label: 'Update status', method: 'POST', path: (d) => `/admission-enquiries/${idOf(d)}/status`, permission: 'admissions.enquiries.update', tone: 'secondary', when: (d) => d?.open !== false && !['converted', 'lost'].includes(d?.status),
            form: { title: 'Update status', fields: [{ kind: 'select', name: 'status', label: 'Status', required: true, options: opts(['contacted', 'visit_scheduled', 'visited', 'application_started', 'lost']) }, { kind: 'textarea', name: 'reason', label: 'Reason (required when lost)', maxLength: 300, showWhen: (v) => v.status === 'lost' }] } },
          { key: 'followup', label: 'Add a follow-up', method: 'POST', path: (d) => `/admission-enquiries/${idOf(d)}/follow-ups`, permission: 'admissions.enquiries.update', tone: 'secondary', when: (d) => d?.open !== false,
            form: { title: 'New follow-up', fields: [{ kind: 'datetime', name: 'dueAt', label: 'Due (YYYY-MM-DD HH:MM)', required: true }, { kind: 'textarea', name: 'note', label: 'What to do', required: true, minLength: 3, maxLength: 300 }] } },
          { key: 'convert', label: 'Convert to application', method: 'POST', path: (d) => `/admission-enquiries/${idOf(d)}/convert`, permission: 'admissions.enquiries.convert', when: (d) => d?.open !== false && !['converted', 'lost'].includes(d?.status),
            form: { title: 'Convert to application', fields: applicationFields(true), initial: (d) => { const [first, ...rest] = String(d?.childName ?? '').trim().split(/\s+/); return { requestedClassId: d?.classApplyingForId, applicant: { firstName: first, lastName: rest.join(' '), dateOfBirth: String(d?.childDob ?? '').slice(0, 10) }, guardians: [{ firstName: String(d?.parentName ?? '').split(/\s+/)[0], lastName: String(d?.parentName ?? '').split(/\s+/).slice(1).join(' '), phone: d?.phone, email: d?.email, relationship: '', isPrimary: true }] }; } } },
        ],
      },
    },
    {
      kind: 'resource', id: 'followups', title: 'My follow-ups due', icon: 'alarm-outline', permission: 'admissions.enquiries.read',
      list: { path: '/admission-enquiries/follow-ups/due', unpaged: true, emptyText: 'No follow-ups are due', row: { title: (r) => r?.childName ?? 'Enquiry', subtitle: (r) => r?.note, meta: (r) => `${r?.parentName ?? ''} · due ${formatDate(r?.dueAt)}` } },
      detail: {
        path: (id) => `/admission-enquiries/${id}`, fromList: true, title: (d) => d?.childName ?? 'Follow-up', subtitle: (d) => d?.enquiryNumber,
        sections: [{ fields: [{ label: 'Parent', value: (d) => d?.parentName }, { label: 'Due', value: (d) => d?.dueAt, format: 'datetime' }, { label: 'To do', value: (d) => d?.note }] }],
        actions: [{ key: 'done', label: 'Mark done', method: 'POST', path: (d) => `/admission-enquiries/${d?.enquiryId}/follow-ups/${d?.followUpId}/done`, permission: 'admissions.enquiries.update' }],
      },
    },
  ],
};
