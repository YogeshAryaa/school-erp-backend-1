/**
 * Pure rules and form shapes for the administration screens. Everything here is mirrored from, and tested against, the
 * backend (grading/rules.js, academicSessions/rules.js, schools/validation.js ...).
 */
import type { FieldDef } from '../../engine/types';
import { opts } from '../../engine/types';
import { getPathValue } from '../../engine/formData';

type Values = Record<string, any>;
const blank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const DAY = 86400000;
const dayMs = (s: unknown) => Date.parse(`${String(s)}T00:00:00Z`);

// ------------------------------------------------------------------ academic sessions
/** Same limits as the backend: the end is after the start, at least 4 weeks, at most 18 months. */
export function sessionDatesProblem(startDate: unknown, endDate: unknown): string | undefined {
  if (blank(startDate) || blank(endDate)) return undefined;
  const a = dayMs(startDate); const b = dayMs(endDate);
  if (Number.isNaN(a) || Number.isNaN(b)) return undefined;
  if (b <= a) return 'The end date must be after the start date.';
  const days = (b - a) / DAY;
  if (days > 550) return 'A session cannot be longer than 18 months.';
  if (days < 28) return 'A session must be at least 4 weeks long.';
  return undefined;
}
export const sessionCheck = (v: Values) => sessionDatesProblem(v.startDate, v.endDate);

/** What an academic session can become next (backend TRANSITIONS). */
export const SESSION_NEXT: Record<string, string[]> = { planned: ['active', 'archived'], active: ['closed'], closed: ['archived'], archived: [] };

// ------------------------------------------------------------------ calendar
export const calendarCheck = (v: Values) => (!blank(v.startDate) && !blank(v.endDate) && dayMs(v.endDate) < dayMs(v.startDate) ? 'The end date cannot be before the start date.' : undefined);

// ------------------------------------------------------------------ grading
export type Band = { grade: string; minPercent: number; maxPercent: number };
/** Bands must tile 0-100 with no gaps or overlaps (backend grading/rules.js validateBands). */
export function bandProblems(bands: Band[]): string[] {
  const problems: string[] = [];
  if (!bands.length) return ['At least one band is required'];
  const sorted = [...bands].sort((a, b) => a.minPercent - b.minPercent);
  if (sorted[0].minPercent !== 0) problems.push('Lowest band must start at 0');
  if (sorted[sorted.length - 1].maxPercent !== 100) problems.push('Highest band must end at 100');
  for (const b of sorted) if (b.maxPercent < b.minPercent) problems.push(`Band ${b.grade}: max is below min`);
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1]; const cur = sorted[i];
    if (cur.minPercent <= prev.maxPercent) problems.push(`Bands ${prev.grade} and ${cur.grade} overlap`);
    else if (cur.minPercent !== prev.maxPercent + 1) problems.push(`Gap between ${prev.grade} and ${cur.grade}`);
  }
  if (new Set(bands.map((b) => b.grade)).size !== bands.length) problems.push('Duplicate grade labels');
  return problems;
}

const typedRows = (v: Values): Values[] => (Array.isArray(v.bands) ? v.bands : []).filter((r: Values) => Object.keys(r).some((k) => !blank(r[k])));
export function gradingCheck(v: Values): string | undefined {
  const rows = typedRows(v);
  if (rows.length > 15) return 'A grading scheme can have at most 15 bands.';
  const bands = rows.map((r) => ({ grade: String(r.grade ?? '').trim(), minPercent: Number(r.minPercent), maxPercent: Number(r.maxPercent) }));
  if (bands.some((b) => Number.isNaN(b.minPercent) || Number.isNaN(b.maxPercent))) return 'Each band needs a from and a to percentage.';
  const p = bandProblems(bands);
  return p.length ? `${p[0]}.` : undefined;
}
export const gradingFields = (): FieldDef[] => [
  { kind: 'text', name: 'name', label: 'Scheme name', required: true, minLength: 2, maxLength: 60 },
  { kind: 'number', name: 'passPercentage', label: 'Pass percentage', required: true, min: 0, max: 100 },
  { kind: 'switch', name: 'isDefault', label: 'Use as the default scheme', help: 'Only one scheme can be the default; the server makes this the only one.' },
  {
    kind: 'lines', name: 'bands', label: 'Grade bands (whole percentages, covering 0 to 100)', required: true, minItems: 1, itemLabel: 'Band',
    item: [
      { kind: 'text', name: 'grade', label: 'Grade (e.g. A1)', required: true, maxLength: 5 },
      { kind: 'integer', name: 'minPercent', label: 'From %', required: true, min: 0, max: 100 },
      { kind: 'integer', name: 'maxPercent', label: 'To %', required: true, min: 0, max: 100 },
      { kind: 'number', name: 'gradePoint', label: 'Grade point (optional)', min: 0, max: 10 },
    ],
  },
];
export const gradingToForm = (d: any): Values => ({
  name: d?.name, passPercentage: d?.passPercentage !== undefined ? String(d.passPercentage) : undefined, isDefault: !!d?.isDefault,
  bands: (d?.bands ?? []).map((b: any) => ({ grade: b.grade, minPercent: String(b.minPercent), maxPercent: String(b.maxPercent), gradePoint: b.gradePoint === null || b.gradePoint === undefined ? '' : String(b.gradePoint) })),
});

// ------------------------------------------------------------------ locations
export const LOCATION_TYPES = ['campus', 'building', 'floor', 'room'];
/** Allowed parent type per location type (backend locations/rules.js). null = may be a top-level place. */
export const PARENT_RULES: Record<string, (string | null)[]> = { campus: [null], building: [null, 'campus'], floor: ['building'], room: ['floor', 'building'] };
export const parentProblem = (type: string, parentType: string | null | undefined): string | undefined => (PARENT_RULES[type]?.includes(parentType ?? null) ? undefined : (parentType ? `A ${type} cannot sit inside a ${parentType}.` : `A ${type} must sit inside another place.`));

// ------------------------------------------------------------------ school settings (one group at a time)
export type SettingsGroup = { key: string; title: string; blurb: string; fields: FieldDef[]; toBody?: (body: any) => any; check?: (v: Values) => string | undefined };
const sw = (name: string, label: string, help?: string): FieldDef => ({ kind: 'switch', name, label, help });
const int = (name: string, label: string, min: number, max: number, help?: string): FieldDef => ({ kind: 'integer', name, label, min, max, required: true, help });
export const DAY_OPTIONS = [{ value: '0', label: 'Sunday' }, { value: '1', label: 'Monday' }, { value: '2', label: 'Tuesday' }, { value: '3', label: 'Wednesday' }, { value: '4', label: 'Thursday' }, { value: '5', label: 'Friday' }, { value: '6', label: 'Saturday' }];

export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    key: 'calendar', title: 'Weekly off days', blurb: 'Days the school is normally closed.',
    fields: [{ kind: 'multiselect', name: 'calendar.weeklyOffDays', label: 'Weekly off days', options: DAY_OPTIONS, help: 'Leave all unticked if the school runs every day.' }],
    toBody: (b) => ({ calendar: { weeklyOffDays: ((b?.calendar?.weeklyOffDays ?? []) as string[]).map(Number) } }),
    check: (v) => ((v['calendar.weeklyOffDays'] ?? []).length > 6 ? 'At most six days can be off.' : undefined),
  },
  {
    key: 'attendance', title: 'Attendance', blurb: 'Late marks, minimum percentage and register locking.',
    fields: [int('attendance.lateAfterMinutes', 'Mark late after (minutes)', 0, 240), { kind: 'number', name: 'attendance.minimumPercentage', label: 'Minimum attendance %', min: 0, max: 100, required: true },
      int('attendance.autoLockAfterHours', 'Lock a register after (hours)', 1, 720), int('attendance.correctionWindowDays', 'Correction window (days)', 0, 90)],
  },
  {
    key: 'fees', title: 'Fees and late fee', blurb: 'Due day and the late fee.',
    fields: [int('fees.dueDayOfMonth', 'Due day of month', 1, 28), sw('fees.lateFee.enabled', 'Charge a late fee'),
      { kind: 'money', name: 'fees.lateFee.flatPaise', label: 'Late fee (₹, flat)', help: 'At most ₹1,00,000.' }, int('fees.lateFee.graceDays', 'Grace days', 0, 60)],
    check: (v) => (Number(String(v['fees.lateFee.flatPaise'] ?? '').replace(/,/g, '')) > 100000 ? 'The late fee cannot be more than ₹1,00,000.' : undefined),
  },
  {
    key: 'documents', title: 'Admission documents', blurb: 'Documents asked for at admission.',
    fields: [{ kind: 'lines', name: 'documents.admissionRequired', label: 'Documents', itemLabel: 'Document', item: [
      { kind: 'text', name: 'code', label: 'Short code (a-z, 0-9, _)', required: true, pattern: '^[a-z0-9_]{2,40}$', patternMessage: '2-40 characters: lowercase letters, digits and _', maxLength: 40 },
      { kind: 'text', name: 'label', label: 'Name shown to staff', required: true, maxLength: 80 }, sw('mandatory', 'Required for admission')] }],
    toBody: (b) => ({ documents: { admissionRequired: b?.documents?.admissionRequired ?? [] } }),
    check: (v) => { const codes = (v['documents.admissionRequired'] ?? []).filter((r: Values) => !blank(r.code)).map((r: Values) => String(r.code).trim()); return new Set(codes).size !== codes.length ? 'Two documents have the same code.' : codes.length > 30 ? 'At most 30 documents.' : undefined; },
  },
  {
    key: 'hr', title: 'Staff attendance and leave', blurb: 'Grace periods, half day and overtime.',
    fields: [int('hr.lateGraceMinutes', 'Late grace (minutes)', 0, 120), int('hr.earlyDepartureGraceMinutes', 'Early departure grace (minutes)', 0, 120), int('hr.halfDayMinutes', 'Half day is under (minutes)', 30, 720),
      sw('hr.overtimeEnabled', 'Count overtime'), int('hr.overtimeAfterMinutes', 'Overtime starts after (minutes)', 0, 240), sw('hr.allowOverlappingLeave', 'Allow overlapping leave'), int('hr.checkInOpensBeforeMinutes', 'Check-in opens before shift (minutes)', 0, 360)],
  },
  {
    key: 'transport', title: 'Transport', blurb: 'Child handover and escalation.',
    fields: [int('transport.handoverRequiredUpToGrade', 'Handover to a guardian required up to class', 0, 12, '0 is pre-primary.'), int('transport.unresolvedEscalationMinutes', 'Escalate an unresolved child after (minutes)', 1, 120), sw('transport.conductorRequired', 'A conductor is required on every trip')],
  },
  { key: 'tasks', title: 'Tasks', blurb: 'When overdue tasks escalate.', fields: [int('tasks.escalationAfterMinutes', 'Escalate after (minutes)', 5, 1440)] },
  {
    key: 'library', title: 'Library', blurb: 'Loan periods, limits and fines.',
    fields: [int('library.loanDaysStudent', 'Student loan (days)', 1, 90), int('library.loanDaysStaff', 'Staff loan (days)', 1, 180), int('library.maxLoansStudent', 'Books per student', 1, 20), int('library.maxLoansStaff', 'Books per staff member', 1, 50),
      int('library.maxRenewals', 'Renewals allowed', 0, 10), { kind: 'money', name: 'library.finePerDayMinor', label: 'Fine per day (₹)', help: 'At most ₹1,000.' }, sw('library.blockOnPendingFines', 'Stop new loans while fines are unpaid')],
    check: (v) => (Number(String(v['library.finePerDayMinor'] ?? '').replace(/,/g, '')) > 1000 ? 'The fine per day cannot be more than ₹1,000.' : undefined),
  },
  { key: 'security', title: 'Visitors', blurb: 'How long a visitor may stay.', fields: [int('security.visitorMaxHours', 'Longest visit (hours)', 1, 24)] },
  { key: 'portal', title: 'Parent and student portal', blurb: 'What families can see and do.', fields: [sw('portal.studentCanViewFees', 'Students can see their fees'), sw('portal.lateSubmissionsAllowed', 'Allow late homework submissions')] },
  { key: 'notifications', title: 'Notification channels', blurb: 'Which channels the school uses.', fields: [sw('notifications.inApp', 'In the app'), sw('notifications.email', 'Email'), sw('notifications.sms', 'SMS')] },
  {
    key: 'approvals', title: 'Approvals', blurb: 'Which requests need a second person to approve.',
    fields: [sw('approvals.refund.required', 'Refunds'), sw('approvals.feeConcession.required', 'Fee concessions'), sw('approvals.payrollRun.required', 'Payroll runs'), sw('approvals.resultCorrection.required', 'Result corrections'), sw('approvals.leave.required', 'Leave'), sw('approvals.attendanceCorrection.required', 'Attendance corrections')],
  },
];

/** Turns the saved settings into the form's starting values. */
export function settingsInitial(group: SettingsGroup, settings: any): Values {
  const out: Values = {};
  for (const f of group.fields) {
    const raw = getPathValue(settings ?? {}, f.name);
    if (raw === undefined || raw === null) continue;
    if (f.kind === 'money') out[f.name] = String(Number(raw) / 100);
    else if (f.kind === 'multiselect') out[f.name] = (raw as unknown[]).map(String);
    else if (f.kind === 'number' || f.kind === 'integer') out[f.name] = String(raw);
    else if (f.kind === 'lines') out[f.name] = (raw as Values[]).map((r) => ({ ...r }));
    else out[f.name] = raw;
  }
  return out;
}

// ------------------------------------------------------------------ school profile
export const LANGUAGE_OPTIONS = [{ value: 'en', label: 'English' }, { value: 'hi', label: 'Hindi' }];
export const schoolFields = (): FieldDef[] => [
  { kind: 'text', name: 'name', label: 'School name', maxLength: 150 },
  { kind: 'text', name: 'timezone', label: 'Time zone', placeholder: 'Asia/Kolkata', help: 'An IANA name such as Asia/Kolkata.', maxLength: 60 },
  { kind: 'select', name: 'defaultLanguage', label: 'Default language', options: LANGUAGE_OPTIONS },
  { kind: 'switch', name: 'multiCampusEnabled', label: 'More than one campus' },
  { kind: 'text', name: 'address.line1', label: 'Address line 1', maxLength: 200 }, { kind: 'text', name: 'address.line2', label: 'Address line 2', maxLength: 200 },
  { kind: 'text', name: 'address.city', label: 'City', maxLength: 80 }, { kind: 'text', name: 'address.state', label: 'State', maxLength: 80 },
  { kind: 'text', name: 'address.pincode', label: 'PIN code', pattern: '^\\d{6}$', patternMessage: '6 digits', maxLength: 6 },
  { kind: 'phone', name: 'contact.phone', label: 'Phone', pattern: '^\\+?[0-9]{8,15}$', patternMessage: '8 to 15 digits', maxLength: 16 },
  { kind: 'email', name: 'contact.email', label: 'Email' }, { kind: 'text', name: 'contact.website', label: 'Website', placeholder: 'https://', maxLength: 200 },
  { kind: 'text', name: 'branding.primaryColor', label: 'Brand colour', placeholder: '#1E88E5', pattern: '^#[0-9a-fA-F]{6}$', patternMessage: 'Use #RRGGBB', maxLength: 7 },
];
export const schoolInitial = (s: any): Values => { const o: Values = {}; for (const f of schoolFields()) { const v = getPathValue(s ?? {}, f.name); if (v !== undefined && v !== null) o[f.name] = v; } return o; };
export const timezoneProblem = (v: unknown): string | undefined => { if (blank(v)) return undefined; try { new Intl.DateTimeFormat('en', { timeZone: String(v).trim() }); return undefined; } catch { return 'That is not a known time zone.'; } };
export const schoolCheck = (v: Values) => timezoneProblem(v.timezone);

// ------------------------------------------------------------------ users
export const userCheck = (v: Values, creating: boolean): string | undefined => (creating && blank(v.email) && blank(v.phone) && blank(v.username) ? 'Give at least one of email, phone or username so the person can sign in.' : undefined);
/** Scopes that need no extra record to be chosen (the backend also allows department/class/section/subject, which need a record). */
export const SIMPLE_SCOPES = ['school', 'own_records', 'assigned_classes', 'assigned_records', 'linked_children'];
export const assignmentCheck = (v: Values): string | undefined => {
  if (blank(v.effectiveFrom) || blank(v.effectiveTo)) return undefined;
  return dayMs(v.effectiveTo) > dayMs(v.effectiveFrom) ? undefined : 'The end date must be after the start date.';
};

// ------------------------------------------------------------------ announcements
export const AUDIENCE_GROUPS = ['parents', 'students', 'teachers', 'employees'];
export const audienceCheck = (v: Values): string | undefined => {
  if (!(v['audience.groups'] ?? []).length) return 'Choose at least one audience group.';
  if ((v['audience.classIds'] ?? []).length > 14) return 'Choose at most 14 classes.';
  if ((v['audience.sectionIds'] ?? []).length > 100) return 'Choose at most 100 sections.';
  return undefined;
};

// ------------------------------------------------------------------ exports and imports
export const EXPORT_FORMATS = ['csv', 'xlsx', 'pdf'];
/** What can be exported, and the read right each needs on top of the export right (backend exports/rules.js). */
export const EXPORT_TYPES = [
  { value: 'students', label: 'Students', permission: 'students.read' }, { value: 'staff_directory', label: 'Staff directory', permission: 'staff.read' },
  { value: 'visitor_log', label: 'Visitor log', permission: 'security.visitors.history' }, { value: 'library_loans', label: 'Library loans', permission: 'library.loans.read' },
  { value: 'inventory_items', label: 'Inventory items', permission: 'inventory.items.read' }, { value: 'audit_logs', label: 'Audit log', permission: 'audit_logs.read' },
];
/** Checks typed export filters before sending (the server also checks). */
export function exportFilterProblem(f: ExportFilters): string | undefined {
  const dateOk = (s?: string) => !s?.trim() || (/^\d{4}-\d{2}-\d{2}$/.test(s.trim()) && !Number.isNaN(dayMs(s.trim())));
  if (!dateOk(f.from) || !dateOk(f.to)) return 'Dates must look like 2026-04-30.';
  if ((f.status ?? '').length > 30) return 'The status filter is too long.';
  return undefined;
}
export type ExportFilters = { status?: string; from?: string; to?: string };
export function exportBody(type: string, format: string, f: ExportFilters = {}): Record<string, unknown> {
  const filters: Record<string, string> = {};
  if (f.status?.trim()) filters.status = f.status.trim();
  if (f.from?.trim()) filters.from = f.from.trim();
  if (f.to?.trim()) filters.to = f.to.trim();
  return { exportType: type, format, ...(Object.keys(filters).length ? { filters } : {}) };
}
export const IMPORT_TYPES = [
  { value: 'students', label: 'Students', permission: 'students.create' }, { value: 'staff', label: 'Staff', permission: 'staff.create' }, { value: 'guardians', label: 'Guardians', permission: 'guardians.create' },
  { value: 'library_books', label: 'Library books', permission: 'library.books.manage' }, { value: 'inventory_items', label: 'Inventory items', permission: 'inventory.items.create' },
];
export const importTypeOptions = () => opts(IMPORT_TYPES.map((t) => t.value), Object.fromEntries(IMPORT_TYPES.map((t) => [t.value, t.label])));
/** A short, readable list of the first few problems the server found in an import file. */
export function importProblemsText(errors: { line?: number; field?: string | null; message?: string }[] | undefined, max = 12): string {
  const rows = errors ?? [];
  if (!rows.length) return '';
  const lines = rows.slice(0, max).map((e) => `${e.line ? `Row ${e.line}` : 'File'}${e.field ? ` (${e.field})` : ''}: ${e.message ?? 'Problem'}`);
  return rows.length > max ? `${lines.join('\n')}\n… and ${rows.length - max} more` : lines.join('\n');
}
