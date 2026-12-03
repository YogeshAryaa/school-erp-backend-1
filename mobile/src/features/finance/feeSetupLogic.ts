/**
 * Pure rules for fee and salary-plan setup, mirrored from the backend (fees/validation.js, fees/rules.js, payroll/rules.js).
 * Kept free of React and network code so the unit tests can run them against the real backend schemas.
 */
import type { FieldDef } from '../../engine/types';
import { opts } from '../../engine/types';
import { feeCategorySource } from '../../lib/sources';
import { paiseToRupees, rupeesToPaise } from '../../lib/format';

type Values = Record<string, any>;

export const CATEGORY_TYPES = ['tuition', 'transport', 'examination', 'activity', 'other'];
export const MAX_ITEMS = 20;
export const MAX_INSTALLMENTS = 12;
export const FULL_SHARE_BP = 10000;

const filled = (rows: unknown): Values[] =>
  (Array.isArray(rows) ? (rows as Values[]) : []).filter((r) => r && Object.values(r).some((x) => x !== undefined && x !== null && String(x).trim() !== '' && x !== false));
const num = (x: unknown): number => (x === undefined || x === null || String(x).trim() === '' ? NaN : Number(String(x).replace(/,/g, '')));
const dateOnly = (x: unknown): string => String(x ?? '').trim().slice(0, 10);
const isoDate = (s: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
/** A typed percentage (e.g. 33.33) to basis points, the way the server stores it. */
export const percentToBp = (percent: unknown): number => Math.round(num(percent) * 100);

// ------------------------------------------------------------------ fee categories
export const categoryFields = (creating: boolean): FieldDef[] => [
  { kind: 'text', name: 'name', label: 'Name (e.g. Tuition)', required: true, minLength: 2, maxLength: 60 },
  ...(creating ? [{ kind: 'text', name: 'code', label: 'Short code (e.g. TUI)', required: true, minLength: 2, maxLength: 20, pattern: '^[A-Za-z0-9_-]{2,20}$', patternMessage: 'Letters, digits, - and _ only', help: 'The code cannot be changed later.' } as FieldDef] : []),
  { kind: 'select', name: 'type', label: 'Type', options: opts(CATEGORY_TYPES), help: 'Leave empty for "Other".' },
];
export const categoryToForm = (d: any): Values => ({ name: d?.name, type: d?.type });

// ------------------------------------------------------------------ fee structures
export const structureFields = (creating: boolean): FieldDef[] => [
  ...(creating ? [
    { kind: 'lookup', name: 'academicSessionId', label: 'Academic session', required: true, source: { path: '/academic-sessions', label: (r: any) => r?.name ?? 'Session', searchParam: false } } as FieldDef,
    { kind: 'lookup', name: 'classId', label: 'Class', required: true, source: { path: '/classes', query: { status: 'active' }, label: (r: any) => r?.name ?? 'Class' } } as FieldDef,
  ] : []),
  { kind: 'text', name: 'name', label: 'Structure name', required: true, minLength: 2, maxLength: 80 },
  {
    kind: 'lines', name: 'items', label: 'Fee heads', required: true, minItems: 1, itemLabel: 'Fee head',
    item: [
      { kind: 'lookup', name: 'categoryId', label: 'Category', required: true, source: feeCategorySource },
      { kind: 'text', name: 'name', label: 'Name on the invoice', required: true, minLength: 2, maxLength: 80 },
      { kind: 'money', name: 'amountPaise', label: 'Amount (₹)', required: true },
    ],
  },
  {
    kind: 'lines', name: 'installments', label: 'Installments (shares must total 100%)', required: true, minItems: 1, itemLabel: 'Installment',
    item: [
      { kind: 'text', name: 'label', label: 'Label (e.g. Term 1)', required: true, minLength: 2, maxLength: 40 },
      { kind: 'date', name: 'dueDate', label: 'Due date', required: true },
      { kind: 'number', name: 'percent', label: 'Share of the total (%)', required: true, min: 0.01, max: 100 },
    ],
  },
];

/** What is wrong with the typed structure, in plain words; undefined when the server will accept it. */
export function structureCheck(v: Values): string | undefined {
  const items = filled(v.items);
  if (items.length < 1) return 'Add at least one fee head.';
  if (items.length > MAX_ITEMS) return `A structure can have at most ${MAX_ITEMS} fee heads.`;
  for (const [i, it] of items.entries()) {
    const paise = rupeesToPaise(String(it.amountPaise ?? '').replace(/,/g, ''));
    if (Number.isNaN(paise) || paise < 1) return `Fee head ${i + 1} needs an amount above zero.`;
  }
  const inst = filled(v.installments);
  if (inst.length < 1) return 'Add at least one installment.';
  if (inst.length > MAX_INSTALLMENTS) return `A structure can have at most ${MAX_INSTALLMENTS} installments.`;
  let total = 0;
  let last = '';
  for (const [i, r] of inst.entries()) {
    const bp = percentToBp(r.percent);
    if (Number.isNaN(bp) || bp < 1 || bp > FULL_SHARE_BP) return `Installment ${i + 1} needs a share between 0.01% and 100%.`;
    total += bp;
    const due = dateOnly(r.dueDate);
    if (!isoDate(due)) return `Installment ${i + 1} needs a due date (YYYY-MM-DD).`;
    if (last && due <= last) return 'Due dates must get later with each installment.';
    last = due;
  }
  if (total !== FULL_SHARE_BP) return `Installment shares add up to ${(total / 100).toFixed(2).replace(/\.?0+$/, '')}%; they must total exactly 100%.`;
  return undefined;
}
export function structureLiveNote(v: Values): { text: string; tone: 'neutral' | 'success' | 'danger' } | undefined {
  const inst = filled(v.installments);
  if (!inst.length) return undefined;
  let bp = 0;
  for (const r of inst) { const x = percentToBp(r.percent); if (!Number.isNaN(x)) bp += x; }
  const pct = (bp / 100).toFixed(2).replace(/\.?0+$/, '') || '0';
  const items = filled(v.items);
  let paise = 0;
  for (const it of items) { const p = rupeesToPaise(String(it.amountPaise ?? '').replace(/,/g, '')); if (!Number.isNaN(p)) paise += p; }
  const total = `Total ₹${paiseToRupees(paise).toLocaleString('en-IN')}`;
  return bp === FULL_SHARE_BP ? { text: `${total} · shares add up to 100%`, tone: 'success' } : { text: `${total} · shares add up to ${pct}% (need 100%)`, tone: bp > FULL_SHARE_BP ? 'danger' : 'neutral' };
}
/** Typed percentages become the basis points the API takes. */
export function structureToBody(b: any): any {
  if (!b || !Array.isArray(b.installments)) return b;
  return { ...b, installments: b.installments.map(({ percent, ...rest }: any) => ({ ...rest, percentBp: percentToBp(percent) })) };
}
export const structureToForm = (d: any): Values => ({
  name: d?.name,
  items: (d?.items ?? []).map((i: any) => ({ categoryId: String(i?.categoryId ?? ''), name: i?.name, amountPaise: String(paiseToRupees(Number(i?.amountPaise ?? 0))) })),
  installments: (d?.installments ?? []).map((i: any) => ({ label: i?.label, dueDate: dateOnly(i?.dueDate), percent: String((Number(i?.percentBp ?? 0)) / 100) })),
});

// ------------------------------------------------------------------ assignments
export const assignFields = (): FieldDef[] => [
  { kind: 'lookup', name: 'feeStructureId', label: 'Fee structure (active)', required: true, source: { path: '/fee-structures', query: { status: 'active' }, searchParam: false, label: (r: any) => r?.name ?? 'Fee structure' } },
  { kind: 'select', name: 'mode', label: 'Assign to', required: true, default: 'section', options: [{ value: 'section', label: 'A whole section' }, { value: 'students', label: 'Chosen students' }] },
  { kind: 'lookup', name: 'sectionId', label: 'Section', required: true, showWhen: (v) => v.mode !== 'students', source: { path: '/sections', query: { status: 'active' }, searchParam: false, label: (r: any) => [r?.className, r?.name].filter(Boolean).join(' · ') || 'Section' } },
  { kind: 'lookupMulti', name: 'studentIds', label: 'Students (up to 500)', required: true, showWhen: (v) => v.mode === 'students', source: { path: '/students', query: { status: 'active' }, label: (r: any) => [[r?.firstName, r?.lastName].filter(Boolean).join(' '), r?.admissionNumber ? `· ${r.admissionNumber}` : ''].filter(Boolean).join(' ') || 'Student' } },
];
/** The server takes exactly one of studentIds or sectionId. */
export function assignToBody(b: any): any {
  const { mode, sectionId, studentIds, ...rest } = b ?? {};
  return mode === 'students' ? { ...rest, studentIds } : { ...rest, sectionId };
}
export function assignCheck(v: Values): string | undefined {
  if (v.mode === 'students') {
    const n = Array.isArray(v.studentIds) ? v.studentIds.length : 0;
    if (n < 1) return 'Choose at least one student.';
    if (n > 500) return 'Choose at most 500 students at a time.';
  } else if (!v.sectionId) return 'Choose a section.';
  return undefined;
}
export function assignResultText(r: any): string {
  const req = Number(r?.requested ?? 0);
  const created = Number(r?.created ?? 0);
  const already = Number(r?.alreadyAssigned ?? 0);
  if (!req) return 'No enrolled students matched, so nothing was assigned.';
  return `Assigned to ${created} student${created === 1 ? '' : 's'}${already ? `; ${already} already had this structure` : ''}.`;
}

// ------------------------------------------------------------------ invoice generation
export const generateFields = (): FieldDef[] => [
  { kind: 'lookup', name: 'feeStructureId', label: 'Fee structure (active)', required: true, source: { path: '/fee-structures', query: { status: 'active' }, searchParam: false, label: (r: any) => r?.name ?? 'Fee structure' } },
  { kind: 'integer', name: 'installmentNumber', label: 'Installment number (1 = first)', required: true, min: 1, max: MAX_INSTALLMENTS, default: 1 },
  { kind: 'date', name: 'issueDate', label: 'Issue date (optional)', help: 'Leave empty to issue today.' },
];
/** People count installments from 1; the API counts from 0. */
export function generateToBody(b: any): any {
  const { installmentNumber, ...rest } = b ?? {};
  return { ...rest, installmentIndex: Number(installmentNumber) - 1 };
}
export function generateResultText(r: any): string {
  const created = Number(r?.created ?? 0);
  const skipped = Number(r?.skipped ?? 0);
  return `${created} invoice${created === 1 ? '' : 's'} created${skipped ? `; ${skipped} skipped because they already exist` : ''}.`;
}
export function lateFeeResultText(r: any): string {
  if (r && r.enabled === false) return 'Late fees are switched off in school settings, so nothing was applied.';
  const n = Number(r?.applied ?? 0);
  return n ? `Late fee added to ${n} overdue invoice${n === 1 ? '' : 's'}.` : 'No overdue invoices needed a late fee.';
}

// ------------------------------------------------------------------ salary plans
export const COMPONENT_TYPES = ['earning', 'deduction'];
export const COMPONENT_CALCS = [{ value: 'basic', label: 'Basic salary' }, { value: 'fixed', label: 'Fixed amount' }, { value: 'percent_of_basic', label: 'Percentage of basic' }];

const componentFields = (): FieldDef[] => [
  { kind: 'text', name: 'code', label: 'Code (e.g. BASIC, HRA)', required: true, minLength: 2, maxLength: 20, pattern: '^[A-Za-z0-9_]{2,20}$', patternMessage: 'Letters, digits and _ only' },
  { kind: 'text', name: 'name', label: 'Name', required: true, minLength: 2, maxLength: 60 },
  { kind: 'select', name: 'type', label: 'Type', required: true, options: opts(COMPONENT_TYPES) },
  { kind: 'select', name: 'calc', label: 'How it is worked out', required: true, options: COMPONENT_CALCS },
  { kind: 'money', name: 'amountMinor', label: 'Amount per month (₹)', required: true, showWhen: (v) => v.calc === 'fixed' },
  { kind: 'number', name: 'percent', label: 'Percentage of basic (%)', required: true, min: 0, max: 1000, showWhen: (v) => v.calc === 'percent_of_basic' },
];
export const planFields = (): FieldDef[] => [
  { kind: 'text', name: 'name', label: 'Plan name', required: true, minLength: 3, maxLength: 80 },
  { kind: 'date', name: 'effectiveFrom', label: 'Effective from', required: true, default: 'today' },
  { kind: 'date', name: 'effectiveUntil', label: 'Effective until (optional)' },
  { kind: 'money', name: 'overtimeRateMinorPerHour', label: 'Overtime rate per hour (₹, optional)', help: 'Only used if overtime is switched on in settings.' },
  { kind: 'lines', name: 'components', label: 'Pay components', required: true, minItems: 1, itemLabel: 'Component', item: componentFields() },
];
/** Same rules as payroll/rules.js PLAN_PROBLEMS, plus the form's own limits. */
export function planCheck(v: Values): string | undefined {
  const comps = filled(v.components);
  if (comps.length < 1) return 'Add at least one component.';
  if (comps.length > 30) return 'A plan can have at most 30 components.';
  const basics = comps.filter((c) => c.calc === 'basic');
  if (basics.length !== 1) return 'Exactly one component must be the basic salary.';
  if (basics[0].type !== 'earning') return 'The basic salary must be an earning.';
  const codes = comps.map((c) => String(c.code ?? '').trim());
  if (new Set(codes).size !== codes.length) return 'Component codes must be unique.';
  for (const c of comps) {
    if (c.calc === 'fixed' && (c.amountMinor === undefined || String(c.amountMinor).trim() === '')) return `${c.code}: a fixed component needs an amount.`;
    if (c.calc === 'percent_of_basic' && Number.isNaN(num(c.percent))) return `${c.code}: a percentage component needs a percentage.`;
  }
  const from = dateOnly(v.effectiveFrom);
  const until = dateOnly(v.effectiveUntil);
  if (from && !isoDate(from)) return 'Effective from must be a date (YYYY-MM-DD).';
  if (until && !isoDate(until)) return 'Effective until must be a date (YYYY-MM-DD).';
  if (from && until && until < from) return 'Effective until must not be before effective from.';
  return undefined;
}
/** Typed percentages become basis points; the basic salary carries neither an amount nor a percentage. */
export function planToBody(b: any): any {
  if (!b || !Array.isArray(b.components)) return b;
  return {
    ...b,
    components: b.components.map(({ percent, ...c }: any) => {
      const out: any = { ...c };
      if (c.calc === 'percent_of_basic') out.percentBp = percentToBp(percent);
      if (c.calc !== 'fixed') delete out.amountMinor;
      return out;
    }),
  };
}
export const planToForm = (d: any): Values => ({
  name: d?.name,
  effectiveFrom: dateOnly(d?.effectiveFrom),
  effectiveUntil: d?.effectiveUntil ? dateOnly(d.effectiveUntil) : '',
  overtimeRateMinorPerHour: d?.overtimeRateMinorPerHour === undefined || d?.overtimeRateMinorPerHour === null ? '' : String(paiseToRupees(Number(d.overtimeRateMinorPerHour))),
  components: (d?.components ?? []).map((c: any) => ({
    code: c?.code, name: c?.name, type: c?.type, calc: c?.calc,
    amountMinor: c?.amountMinor === undefined || c?.amountMinor === null ? '' : String(paiseToRupees(Number(c.amountMinor))),
    percent: c?.percentBp === undefined || c?.percentBp === null ? '' : String(Number(c.percentBp) / 100),
  })),
});
