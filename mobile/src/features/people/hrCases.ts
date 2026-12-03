import type { ActionDef, FieldDef, ModuleDef } from '../../engine/types';
import { opts } from '../../engine/types';
import { formatDate, humanize, statusTone } from '../../lib/format';
import { staffSource, studentSource } from '../../lib/sources';
import { departmentSource, jobRoleSource } from './staff';

const badge = (s: any) => (s ? { text: humanize(String(s)), tone: statusTone(s) } : undefined);
const idOf = (d: any) => d?._id ?? d?.id;
const day = (v: any) => (v ? String(v).slice(0, 10) : '');
const personName = (c: any) => [c?.firstName, c?.lastName].filter(Boolean).join(' ');
const reason5 = (label = 'Reason'): FieldDef => ({ kind: 'textarea', name: 'reason', label, required: true, minLength: 5, maxLength: 500 });
const reason3 = (label = 'Reason'): FieldDef => ({ kind: 'textarea', name: 'reason', label, required: true, minLength: 3, maxLength: 500 });
const EMPLOYMENT = ['permanent', 'probationary', 'temporary', 'part_time', 'contract', 'outsourced', 'substitute'];

// ------------------------------------------------------------------ certificates
export const certificates: ModuleDef = {
  key: 'certificates', title: 'Certificates', icon: 'ribbon-outline', blurb: 'Bonafide, character, study and transfer certificates.',
  screens: [{
    kind: 'resource', id: 'certificates', title: 'Certificates', icon: 'ribbon-outline', permission: 'certificates.read',
    list: { path: '/certificates', filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['requested', 'approved', 'issued', 'rejected', 'cancelled', 'revoked']) }, { kind: 'select', name: 'certificateType', label: 'Type', options: opts(['bonafide', 'character', 'transfer', 'study']) }, { kind: 'lookup', name: 'studentId', label: 'Student', source: studentSource }], row: { title: (r) => `${humanize(r?.certificateType ?? 'Certificate')} certificate`, subtitle: (r) => r?.certificateNumber ?? r?.purpose, meta: (r) => formatDate(r?.createdAt), badge: (r) => badge(r?.status) } },
    create: { path: '/certificates', permission: 'certificates.request', label: 'Request', form: { title: 'Request a certificate', fields: [{ kind: 'lookup', name: 'studentId', label: 'Student', required: true, source: studentSource }, { kind: 'select', name: 'certificateType', label: 'Type', required: true, options: opts(['bonafide', 'character', 'transfer', 'study']) }, { kind: 'text', name: 'purpose', label: 'Purpose', maxLength: 200 }] } },
    detail: {
      path: (id) => `/certificates/${id}`, select: (d) => d?.certificate ?? d, title: (d) => `${humanize(d?.certificateType ?? 'Certificate')} certificate`, subtitle: (d) => d?.certificateNumber, badge: (d) => badge(d?.status),
      sections: [{ fields: [{ label: 'Student', value: (d) => d?.content?.studentName }, { label: 'Purpose', value: (d) => d?.purpose }, { label: 'Number', value: (d) => d?.certificateNumber }, { label: 'Verification code', value: (d) => d?.verificationCode }, { label: 'Decision note', value: (d) => d?.decisionReason }, { label: 'Revoked because', value: (d) => d?.revokeReason }] }],
      pdf: [{ label: 'Download PDF', path: (d) => `/certificates/${idOf(d)}/pdf`, filename: (d) => `certificate-${d?.certificateNumber ?? idOf(d)}.pdf`, permission: 'certificates.read' }],
      actions: [
        { key: 'approve', label: 'Approve', method: 'POST', path: (d) => `/certificates/${idOf(d)}/approve`, permission: 'certificates.approve', when: (d) => d?.status === 'requested' },
        { key: 'reject', label: 'Reject', method: 'POST', path: (d) => `/certificates/${idOf(d)}/reject`, permission: 'certificates.approve', tone: 'danger', when: (d) => d?.status === 'requested', form: { title: 'Reject request', submitLabel: 'Reject', fields: [reason5()] } },
        { key: 'issue', label: 'Issue certificate', method: 'POST', path: (d) => `/certificates/${idOf(d)}/issue`, permission: 'certificates.issue', when: (d) => d?.status === 'approved', confirm: 'Issue this certificate? A number and verification code will be generated.' },
        { key: 'cancel', label: 'Cancel request', method: 'POST', path: (d) => `/certificates/${idOf(d)}/cancel`, permission: 'certificates.request', tone: 'secondary', when: (d) => ['requested', 'approved'].includes(d?.status), confirm: 'Cancel this request?' },
        { key: 'revoke', label: 'Revoke', method: 'POST', path: (d) => `/certificates/${idOf(d)}/revoke`, permission: 'certificates.revoke', tone: 'danger', when: (d) => d?.status === 'issued', form: { title: 'Revoke certificate', submitLabel: 'Revoke', fields: [reason5()] } },
      ],
    },
  }],
};

// ------------------------------------------------------------------ grievances (restricted)
const complaintCategories = ['harassment', 'safeguarding', 'discrimination', 'misconduct', 'workplace', 'financial', 'other'];
const complaintRow = { title: (r: any) => r?.caseNumber ?? 'Complaint', subtitle: (r: any) => humanize(r?.category ?? ''), meta: (r: any) => formatDate(r?.createdAt), badge: (r: any) => badge(r?.status) };
const complaintDetail = (): any => ({
  path: (id: string) => `/complaints/${id}`, select: (d: any) => d?.complaint ?? d, title: (d: any) => d?.caseNumber ?? 'Complaint', subtitle: (d: any) => humanize(d?.category ?? ''), badge: (d: any) => badge(d?.status),
  sections: [{ fields: [{ label: 'Priority', value: (d: any) => humanize(d?.priority ?? '') }, { label: 'Anonymous', value: (d: any) => d?.anonymous, format: 'bool' }, { label: 'Description', value: (d: any) => d?.restrictedDescription }, { label: 'Resolution', value: (d: any) => d?.restrictedResolution }] }],
  actions: [
    { key: 'triage', label: 'Triage and assign', method: 'POST', path: (d: any) => `/complaints/${idOf(d)}/triage`, permission: 'grievances.triage', when: (d: any) => d?.status === 'received', form: { title: 'Assign an investigator', fields: [{ kind: 'lookup', name: 'assignedInvestigatorStaffId', label: 'Investigator', required: true, source: staffSource }, { kind: 'select', name: 'priority', label: 'Priority', required: true, default: 'normal', options: opts(['normal', 'high', 'urgent']) }] } },
    { key: 'start', label: 'Start investigation', method: 'POST', path: (d: any) => `/complaints/${idOf(d)}/start`, permission: 'grievances.report', when: (d: any) => d?.status === 'triaged' },
    { key: 'escalate', label: 'Escalate', method: 'POST', path: (d: any) => `/complaints/${idOf(d)}/escalate`, permission: 'grievances.report', tone: 'secondary', when: (d: any) => ['triaged', 'investigating'].includes(d?.status), form: { title: 'Escalate', fields: [reason5()] } },
    { key: 'resolve', label: 'Record resolution', method: 'POST', path: (d: any) => `/complaints/${idOf(d)}/resolve`, permission: 'grievances.report', when: (d: any) => ['investigating', 'escalated'].includes(d?.status), form: { title: 'Resolution', fields: [{ kind: 'textarea', name: 'restrictedResolution', label: 'What was found and done', required: true, minLength: 20, maxLength: 4000 }] } },
    { key: 'close', label: 'Close case', method: 'POST', path: (d: any) => `/complaints/${idOf(d)}/close`, permission: 'grievances.triage', tone: 'secondary', when: (d: any) => d?.status === 'resolved', confirm: 'Close this case?' },
  ] as ActionDef[],
});
export const grievances: ModuleDef = {
  key: 'grievances', title: 'Complaints', icon: 'shield-outline', blurb: 'Confidential complaints and investigations.',
  screens: [
    { kind: 'resource', id: 'mine', title: 'My complaints', icon: 'person-outline', permission: 'grievances.report',
      list: { path: '/complaints/mine', unpaged: true, emptyText: 'You have not raised any complaints', row: complaintRow },
      create: { path: '/complaints', permission: 'grievances.report', label: 'Raise a complaint', form: { title: 'Raise a complaint', submitLabel: 'Submit in confidence', fields: [{ kind: 'select', name: 'category', label: 'Category', required: true, options: opts(complaintCategories) }, { kind: 'textarea', name: 'restrictedDescription', label: 'What happened (kept confidential)', required: true, minLength: 20, maxLength: 5000 }, { kind: 'lookupMulti', name: 'subjectStaffIds', label: 'Staff involved (optional)', source: staffSource }, { kind: 'switch', name: 'anonymous', label: 'Hide my name from reviewers' }] } },
      detail: complaintDetail() },
    { kind: 'resource', id: 'all', title: 'All complaints', icon: 'file-tray-full-outline', permission: 'grievances.read',
      list: { path: '/complaints', filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['received', 'triaged', 'investigating', 'escalated', 'resolved', 'closed']) }, { kind: 'select', name: 'category', label: 'Category', options: opts(complaintCategories) }], row: complaintRow },
      // GET /complaints/{id} needs the reporter permission, so reviewers work from the list row (no restricted text is shown here).
      detail: { ...complaintDetail(), fromList: true } },
  ],
};

// ------------------------------------------------------------------ recruitment
const vacancyFields = (create: boolean): FieldDef[] => [
  { kind: 'text', name: 'title', label: 'Title', required: create, minLength: 3, maxLength: 120 },
  ...(create ? [{ kind: 'lookup', name: 'jobRoleId', label: 'Job role', required: true, source: jobRoleSource } as FieldDef, { kind: 'lookup', name: 'departmentId', label: 'Department', source: departmentSource } as FieldDef] : []),
  { kind: 'integer', name: 'openings', label: 'Openings', required: create, min: 1, max: 100 },
  { kind: 'textarea', name: 'description', label: 'Description', maxLength: 3000 }, { kind: 'textarea', name: 'requirements', label: 'Requirements', maxLength: 2000 },
  { kind: 'date', name: 'closesOn', label: 'Closes on (YYYY-MM-DD)' },
];
const lastOpenInterview = (d: any) => [...(d?.interviews ?? [])].reverse().find((i: any) => !i?.result);
const appName = (d: any) => personName(d?.candidate) || 'Candidate';

export const recruitment: ModuleDef = {
  key: 'recruitment', title: 'Recruitment', icon: 'person-add-outline', blurb: 'Vacancies, candidates, interviews and hiring.',
  screens: [
    { kind: 'resource', id: 'vacancies', title: 'Vacancies', icon: 'megaphone-outline', permission: 'recruitment.vacancies.read',
      list: { path: '/vacancies', searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['draft', 'open', 'closed', 'filled']) }], row: { title: (r) => r?.title ?? 'Vacancy', subtitle: (r) => `${r?.openings ?? 1} opening(s)`, meta: (r) => (r?.closesOn ? `Closes ${formatDate(r.closesOn)}` : undefined), badge: (r) => badge(r?.status) } },
      create: { path: '/vacancies', permission: 'recruitment.vacancies.create', form: { title: 'New vacancy', fields: vacancyFields(true) } },
      detail: { path: (id) => `/vacancies/${id}`, fromList: true, select: (d) => d?.vacancy ?? d, title: (d) => d?.title ?? 'Vacancy', badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Openings', value: (d) => d?.openings }, { label: 'Closes', value: (d) => d?.closesOn, format: 'date' }, { label: 'Description', value: (d) => d?.description }, { label: 'Requirements', value: (d) => d?.requirements }] }],
        edit: { permission: 'recruitment.vacancies.update', path: (d) => `/vacancies/${idOf(d)}`, form: { title: 'Edit vacancy', fields: vacancyFields(false), initial: (d) => ({ ...d, closesOn: day(d?.closesOn) }) } },
        actions: [
          { key: 'open', label: 'Open for applications', method: 'POST', path: (d) => `/vacancies/${idOf(d)}/open`, permission: 'recruitment.vacancies.update', when: (d) => d?.status === 'draft' },
          { key: 'close', label: 'Close vacancy', method: 'POST', path: (d) => `/vacancies/${idOf(d)}/close`, permission: 'recruitment.vacancies.update', tone: 'secondary', when: (d) => d?.status === 'open', confirm: 'Stop accepting applications?' },
        ] } },
    { kind: 'resource', id: 'applications', title: 'Applications', icon: 'people-outline', permission: 'recruitment.applications.read',
      list: { path: '/recruitment-applications', searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['received', 'screening', 'interview', 'offered', 'hired', 'rejected', 'withdrawn']) }], row: { title: appName, subtitle: (r) => r?.candidate?.email ?? r?.candidate?.phone, meta: (r) => formatDate(r?.createdAt), badge: (r) => badge(r?.status) } },
      create: { path: '/recruitment-applications', permission: 'recruitment.applications.create', label: 'Add candidate', form: { title: 'Add a candidate', fields: [{ kind: 'lookup', name: 'vacancyId', label: 'Vacancy', required: true, source: { path: '/vacancies', query: { status: 'open' }, label: (r: any) => r?.title ?? 'Vacancy' } }, { kind: 'text', name: 'candidate.firstName', label: 'First name', required: true, maxLength: 60 }, { kind: 'text', name: 'candidate.lastName', label: 'Last name', required: true, maxLength: 60 }, { kind: 'email', name: 'candidate.email', label: 'Email' }, { kind: 'phone', name: 'candidate.phone', label: 'Phone' }, { kind: 'text', name: 'candidate.qualifications', label: 'Qualifications', maxLength: 500 }, { kind: 'number', name: 'candidate.experienceYears', label: 'Years of experience', min: 0, max: 60 }] } },
      detail: { path: (id) => `/recruitment-applications/${id}`, select: (d) => d?.application ?? d, title: appName, subtitle: (d) => d?.candidate?.email, badge: (d) => badge(d?.status),
        sections: [
          { fields: [{ label: 'Phone', value: (d) => d?.candidate?.phone }, { label: 'Qualifications', value: (d) => d?.candidate?.qualifications }, { label: 'Experience (years)', value: (d) => d?.candidate?.experienceYears }, { label: 'Decision', value: (d) => (d?.decision ? `${humanize(d.decision.outcome ?? '')}${d.decision.reason ? `: ${d.decision.reason}` : ''}` : undefined) }] },
          { title: 'Interviews', fields: [{ label: 'Scheduled', format: 'list', value: (d) => (d?.interviews ?? []).map((i: any) => `${formatDate(i?.scheduledAt)} · ${humanize(i?.mode ?? '')}${i?.result ? ` · ${humanize(i.result.result ?? i.result)}` : ' · awaiting result'}`) }] },
        ],
        actions: [
          { key: 'screen', label: 'Move to screening', method: 'POST', path: (d) => `/recruitment-applications/${idOf(d)}/screen`, permission: 'recruitment.applications.review', when: (d) => d?.status === 'received' },
          { key: 'interview', label: 'Schedule interview', method: 'POST', path: (d) => `/recruitment-applications/${idOf(d)}/interviews`, permission: 'recruitment.applications.review', tone: 'secondary', when: (d) => ['screening', 'interview'].includes(d?.status), form: { title: 'Schedule interview', fields: [{ kind: 'datetime', name: 'scheduledAt', label: 'When (YYYY-MM-DD HH:MM)', required: true }, { kind: 'select', name: 'mode', label: 'Mode', required: true, options: opts(['in_person', 'phone', 'video']) }, { kind: 'lookupMulti', name: 'panelStaffIds', label: 'Panel (1 to 6)', required: true, source: staffSource }] } },
          { key: 'result', label: 'Record interview result', method: 'POST', path: (d) => `/recruitment-applications/${idOf(d)}/interviews/${idOf(lastOpenInterview(d))}/result`, permission: 'recruitment.applications.review', tone: 'secondary', when: (d) => d?.status === 'interview' && !!lastOpenInterview(d), form: { title: 'Interview result', fields: [{ kind: 'select', name: 'result', label: 'Result', required: true, options: opts(['recommend', 'hold', 'reject']) }, { kind: 'textarea', name: 'notes', label: 'Notes', required: true, minLength: 3, maxLength: 1000 }] } },
          { key: 'offer', label: 'Make an offer', method: 'POST', path: (d) => `/recruitment-applications/${idOf(d)}/offer`, permission: 'recruitment.applications.decide', when: (d) => d?.status === 'interview', confirm: 'Make an offer to this candidate?' },
          { key: 'hire', label: 'Hire and create staff record', method: 'POST', path: (d) => `/recruitment-applications/${idOf(d)}/hire`, permission: 'staff.create', when: (d) => d?.status === 'offered', form: { title: 'Hire', fields: [{ kind: 'date', name: 'joiningDate', label: 'Joining date', required: true }, { kind: 'select', name: 'employmentType', label: 'Employment type', required: true, options: opts(EMPLOYMENT) }, { kind: 'text', name: 'employeeCode', label: 'Employee code (optional)', pattern: '^[A-Za-z0-9_-]{2,20}$', patternMessage: 'Letters, digits, - and _ (2 to 20)', maxLength: 20 }, { kind: 'date', name: 'dateOfBirth', label: 'Date of birth' }] } },
          { key: 'reject', label: 'Reject', method: 'POST', path: (d) => `/recruitment-applications/${idOf(d)}/reject`, permission: 'recruitment.applications.decide', tone: 'danger', when: (d) => ['screening', 'interview', 'offered'].includes(d?.status), form: { title: 'Reject candidate', submitLabel: 'Reject', fields: [reason3()] } },
          { key: 'withdraw', label: 'Withdraw', method: 'POST', path: (d) => `/recruitment-applications/${idOf(d)}/withdraw`, permission: 'recruitment.applications.review', tone: 'danger', when: (d) => ['received', 'screening', 'interview', 'offered'].includes(d?.status), form: { title: 'Withdraw application', submitLabel: 'Withdraw', fields: [reason3()] } },
        ] } },
  ],
};

// ------------------------------------------------------------------ performance + training
const goalLine: FieldDef[] = [{ kind: 'text', name: 'title', label: 'Goal', required: true, minLength: 2, maxLength: 150 }, { kind: 'text', name: 'outcome', label: 'Outcome', maxLength: 300 }];
const reviewRow = { title: (r: any) => r?.reviewPeriod ?? 'Review', subtitle: (r: any) => r?.feedback, meta: (r: any) => formatDate(r?.createdAt), badge: (r: any) => badge(r?.status) };
const reviewSections = [{ fields: [{ label: 'Feedback', value: (d: any) => d?.feedback }, { label: 'Training needs', value: (d: any) => d?.trainingNeeds }] }, { title: 'Goals', fields: [{ label: 'Goals', format: 'list' as const, value: (d: any) => (d?.goals ?? []).map((g: any) => `${g?.title}${g?.outcome ? `: ${g.outcome}` : ''}`) }] }];
export const performance: ModuleDef = {
  key: 'performance', title: 'Performance', icon: 'trending-up-outline', blurb: 'Staff reviews and goals.',
  screens: [
    { kind: 'resource', id: 'mine', title: 'My reviews', icon: 'person-outline', permission: 'performance.reviews.read_own',
      list: { path: '/staff-reviews/mine', unpaged: true, emptyText: 'No reviews yet', row: reviewRow },
      detail: { path: (id) => `/staff-reviews/${id}`, fromList: true, title: (d) => d?.reviewPeriod ?? 'Review', badge: (d) => badge(d?.status), sections: reviewSections,
        actions: [{ key: 'ack', label: 'Acknowledge', method: 'POST', path: (d) => `/staff-reviews/${idOf(d)}/acknowledge`, permission: 'performance.reviews.read_own', when: (d) => d?.status === 'submitted', confirm: 'Confirm you have read this review.' }] } },
    { kind: 'resource', id: 'reviews', title: 'Staff reviews', icon: 'clipboard-outline', permission: 'performance.reviews.read',
      list: { path: '/staff-reviews', filters: [{ kind: 'lookup', name: 'staffId', label: 'Staff member', source: staffSource }, { kind: 'select', name: 'status', label: 'Status', options: opts(['draft', 'submitted', 'acknowledged']) }], row: reviewRow },
      create: { path: '/staff-reviews', permission: 'performance.reviews.create', form: { title: 'New review', fields: [{ kind: 'lookup', name: 'staffId', label: 'Staff member', required: true, source: staffSource }, { kind: 'text', name: 'reviewPeriod', label: 'Review period (e.g. 2026-27 Term 1)', required: true, minLength: 4, maxLength: 30 }, { kind: 'lines', name: 'goals', label: 'Goals (up to 10)', itemLabel: 'Goal', item: goalLine }, { kind: 'textarea', name: 'feedback', label: 'Feedback', maxLength: 3000 }, { kind: 'textarea', name: 'trainingNeeds', label: 'Training needs', maxLength: 500 }] } },
      detail: { path: (id) => `/staff-reviews/${id}`, fromList: true, title: (d) => d?.reviewPeriod ?? 'Review', badge: (d) => badge(d?.status), sections: reviewSections,
        actions: [
          { key: 'edit', label: 'Edit draft', method: 'PATCH', path: (d) => `/staff-reviews/${idOf(d)}`, permission: 'performance.reviews.create', tone: 'secondary', when: (d) => d?.status === 'draft', form: { title: 'Edit review', fields: [{ kind: 'lines', name: 'goals', label: 'Goals (up to 10)', itemLabel: 'Goal', item: goalLine }, { kind: 'textarea', name: 'feedback', label: 'Feedback', maxLength: 3000 }, { kind: 'textarea', name: 'trainingNeeds', label: 'Training needs', maxLength: 500 }], initial: (d) => ({ goals: (d?.goals ?? []).map((g: any) => ({ title: g?.title, outcome: g?.outcome })), feedback: d?.feedback, trainingNeeds: d?.trainingNeeds }) } },
          { key: 'submit', label: 'Submit to staff member', method: 'POST', path: (d) => `/staff-reviews/${idOf(d)}/submit`, permission: 'performance.reviews.create', when: (d) => d?.status === 'draft', confirm: 'Submit this review? The staff member will be able to read it.' },
        ] } },
  ],
};

const trainingRow = { title: (r: any) => r?.courseName ?? 'Training', subtitle: (r: any) => r?.provider, meta: (r: any) => `Completed ${formatDate(r?.completedAt)}${r?.expiresAt ? ` · expires ${formatDate(r.expiresAt)}` : ''}`, badge: (r: any) => badge(r?.status) };
const trainingDetail = (canDelete: boolean): any => ({ path: (id: string) => `/training-records/${id}`, fromList: true, select: (d: any) => d?.training ?? d, title: (d: any) => d?.courseName ?? 'Training', badge: (d: any) => badge(d?.status),
  sections: [{ fields: [{ label: 'Provider', value: (d: any) => d?.provider }, { label: 'Completed', value: (d: any) => d?.completedAt, format: 'date' }, { label: 'Expires', value: (d: any) => d?.expiresAt, format: 'date' }, { label: 'Notes', value: (d: any) => d?.notes }] }],
  actions: canDelete ? [{ key: 'delete', label: 'Remove record', method: 'DELETE', path: (d: any) => `/training-records/${idOf(d)}`, permission: 'training.manage', tone: 'danger', confirm: 'Remove this training record?', after: 'back' }] : [] });
export const training: ModuleDef = {
  key: 'training', title: 'Training', icon: 'school-outline', blurb: 'Courses completed and renewals due.',
  screens: [
    { kind: 'resource', id: 'mine', title: 'My training', icon: 'person-outline', permission: 'training.read_own', list: { path: '/training-records/mine', unpaged: true, emptyText: 'No training recorded', row: trainingRow }, detail: trainingDetail(false) },
    { kind: 'resource', id: 'records', title: 'Training records', icon: 'list-outline', permission: 'training.read',
      list: { path: '/training-records', filters: [{ kind: 'lookup', name: 'staffId', label: 'Staff member', source: staffSource }, { kind: 'select', name: 'expiring', label: 'Renewals', options: [{ value: 'true', label: 'Expiring soon' }] }], row: trainingRow },
      create: { path: '/training-records', permission: 'training.manage', form: { title: 'Record training', fields: [{ kind: 'lookup', name: 'staffId', label: 'Staff member', required: true, source: staffSource }, { kind: 'text', name: 'courseName', label: 'Course', required: true, minLength: 2, maxLength: 120 }, { kind: 'text', name: 'provider', label: 'Provider', maxLength: 100 }, { kind: 'date', name: 'completedAt', label: 'Completed on', required: true }, { kind: 'date', name: 'expiresAt', label: 'Expires on' }, { kind: 'textarea', name: 'notes', label: 'Notes', maxLength: 300 }] } },
      detail: trainingDetail(true) },
  ],
};

// ------------------------------------------------------------------ staff exit cases (shown in the Staff module)
export const exitScreen = {
  kind: 'resource' as const, id: 'exits', title: 'Exit cases', icon: 'log-out-outline', permission: 'staff.exit.read',
  list: { path: '/exit-cases', filters: [{ kind: 'select' as const, name: 'status', label: 'Status', options: opts(['initiated', 'clearancePending', 'approved', 'completed', 'cancelled']) }], row: { title: (r: any) => humanize(r?.exitType ?? 'Exit'), subtitle: (r: any) => `Effective ${formatDate(r?.effectiveDate)}`, badge: (r: any) => badge(r?.status) } },
  detail: { path: (id: string) => `/exit-cases/${id}`, select: (d: any) => ({ ...(d?.exit ?? d), blockers: d?.blockers ?? [] }), title: (d: any) => humanize(d?.exitType ?? 'Exit'), subtitle: (d: any) => `Effective ${formatDate(d?.effectiveDate)}`, badge: (d: any) => badge(d?.status),
    sections: [
      { fields: [{ label: 'Reason', value: (d: any) => d?.restrictedReason }, { label: 'Blockers', format: 'list' as const, value: (d: any) => (d?.blockers ?? []).map((b: any) => (typeof b === 'string' ? b : b?.message ?? b?.label ?? JSON.stringify(b))) }] },
      { title: 'Clearance', fields: [{ label: 'Items', format: 'list' as const, value: (d: any) => (d?.clearanceItems ?? []).map((i: any) => `${i?.cleared ? '✓' : '○'} ${i?.label ?? i?.code}`) }] },
    ],
    actions: [
      { key: 'start', label: 'Start clearance', method: 'POST' as const, path: (d: any) => `/exit-cases/${idOf(d)}/start-clearance`, permission: 'staff.exit.initiate', when: (d: any) => d?.status === 'initiated' },
      { key: 'approve', label: 'Approve exit', method: 'POST' as const, path: (d: any) => `/exit-cases/${idOf(d)}/approve`, permission: 'staff.exit.approve', when: (d: any) => d?.status === 'clearancePending', confirm: 'Approve this exit? All clearance items must be done.' },
      { key: 'complete', label: 'Complete exit', method: 'POST' as const, path: (d: any) => `/exit-cases/${idOf(d)}/complete`, permission: 'staff.exit.complete', tone: 'danger' as const, when: (d: any) => d?.status === 'approved', confirm: 'Complete the exit? The staff member’s login is revoked.' },
      { key: 'cancel', label: 'Cancel exit', method: 'POST' as const, path: (d: any) => `/exit-cases/${idOf(d)}/cancel`, permission: 'staff.exit.initiate', tone: 'secondary' as const, when: (d: any) => ['initiated', 'clearancePending'].includes(d?.status), confirm: 'Cancel this exit process?' },
    ] as ActionDef[] },
};
