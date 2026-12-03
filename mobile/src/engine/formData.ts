/**
 * Pure form logic shared by the form screen and the contract tests: initial values, client-side validation, and the
 * conversion of what the user typed into the exact JSON body the API expects (strict Zod schemas reject unknown fields,
 * so empty optional fields are OMITTED rather than sent as '').
 */
import { isDateOnly, isTimeOfDay, rupeesToPaise, todayISO } from '../lib/format';
import type { FieldDef, FormDef } from './types';

export type Values = Record<string, any>;

export function setPath(target: Values, path: string, value: unknown): void {
  const keys = path.split('.');
  let cur = target;
  keys.slice(0, -1).forEach((k) => { if (typeof cur[k] !== 'object' || cur[k] === null) cur[k] = {}; cur = cur[k]; });
  cur[keys[keys.length - 1]] = value;
}

export function getPathValue(source: Values, path: string): any {
  return path.split('.').reduce<any>((acc, k) => (acc === null || acc === undefined ? undefined : acc[k]), source);
}

const isEmpty = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);
/** A repeating-group row the user never touched (all blank; unticked switches don't count as input). */
const rowIsBlank = (r: Values) => Object.keys(r).every((k) => isEmpty(r[k]) || r[k] === false);

export function defaultFor(f: FieldDef): any {
  switch (f.kind) {
    case 'switch': return f.default ?? false;
    case 'multiselect': return f.default ?? [];
    case 'lookupMulti': return [];
    case 'lines': return Array.from({ length: Math.max(f.minItems ?? 0, 0) }, () => initialValues(f.item));
    case 'date': return f.default === 'today' ? todayISO() : (f.default ?? '');
    case 'number': case 'integer': case 'money': return f.default !== undefined ? String(f.kind === 'money' ? f.default / 100 : f.default) : '';
    case 'file': return null;
    default: return (f as any).default ?? '';
  }
}

/** Starting values for a form (flat keys by field name, dotted names stay dotted in state). */
export function initialValues(fields: FieldDef[], seed: Values = {}): Values {
  const out: Values = {};
  for (const f of fields) {
    const seeded = seed[f.name] ?? getPathValue(seed, f.name);
    out[f.name] = seeded !== undefined && seeded !== null ? seeded : defaultFor(f);
  }
  return out;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Parses a user-typed number; returns NaN when not numeric. Accepts commas as thousand separators. */
const parseNum = (v: unknown): number => (typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim()));

const visible = (f: FieldDef, values: Values) => !f.showWhen || f.showWhen(values);

/** Client-side checks (the server remains the authority). Returns { fieldName: message }. */
export function validateFields(fields: FieldDef[], values: Values, prefix = ''): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const f of fields) {
    if (!visible(f, values)) continue;
    const key = `${prefix}${f.name}`;
    const v = values[f.name];
    if (f.required && (isEmpty(v) || (f.kind === 'file' && !v))) { errors[key] = 'Required'; continue; }
    if (isEmpty(v)) continue;
    switch (f.kind) {
      case 'email': if (!EMAIL.test(String(v).trim())) errors[key] = 'Enter a valid email address'; break;
      case 'date': if (!isDateOnly(v)) errors[key] = 'Use YYYY-MM-DD'; break;
      case 'time': if (!isTimeOfDay(v)) errors[key] = 'Use HH:mm (24-hour)'; break;
      case 'datetime': if (!/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}$/.test(String(v)) || Number.isNaN(Date.parse(String(v).replace(' ', 'T')))) errors[key] = 'Use YYYY-MM-DD HH:mm'; break;
      case 'number': case 'integer': case 'money': {
        const n = parseNum(v);
        if (Number.isNaN(n)) { errors[key] = 'Enter a number'; break; }
        if (f.kind === 'integer' && !Number.isInteger(n)) errors[key] = 'Enter a whole number';
        else if (f.kind === 'money' && n < 0 && !f.allowNegative) errors[key] = 'Amount cannot be negative';
        else if ((f.kind === 'number' || f.kind === 'integer') && f.min !== undefined && n < f.min) errors[key] = `Must be at least ${f.min}`;
        else if ((f.kind === 'number' || f.kind === 'integer') && f.max !== undefined && n > f.max) errors[key] = `Must be at most ${f.max}`;
        break;
      }
      case 'text': case 'textarea': case 'password': case 'phone':
        if (f.maxLength && String(v).length > f.maxLength) errors[key] = `At most ${f.maxLength} characters`;
        else if (f.kind !== 'password' && f.minLength && String(v).trim().length < f.minLength) errors[key] = `At least ${f.minLength} characters`;
        else if (f.kind !== 'password' && f.pattern && !new RegExp(f.pattern).test(String(v).trim())) errors[key] = f.patternMessage ?? 'Not in the expected format';
        break;
      case 'lines': {
        const rows = (v as Values[]).filter((r) => !rowIsBlank(r));
        if (f.minItems && rows.length < f.minItems) errors[key] = `Add at least ${f.minItems}`;
        (v as Values[]).forEach((row, i) => {
          if (rowIsBlank(row)) return;
          Object.assign(errors, validateFields(f.item, row, `${key}.${i}.`));
        });
        break;
      }
      default: break;
    }
  }
  return errors;
}

/** Converts one field's raw value to its API value; `undefined` means "omit". */
export function coerceField(f: FieldDef, raw: unknown): unknown {
  switch (f.kind) {
    case 'text': case 'textarea': case 'email': case 'phone': case 'password': case 'time': {
      if (isEmpty(raw)) return undefined;
      return f.kind === 'password' ? String(raw) : String(raw).trim();
    }
    case 'number': case 'integer': { if (isEmpty(raw)) return undefined; const n = parseNum(raw); return Number.isNaN(n) ? undefined : (f.kind === 'integer' ? Math.round(n) : n); }
    case 'money': { if (isEmpty(raw)) return undefined; const p = rupeesToPaise(typeof raw === 'number' ? raw : String(raw)); return Number.isNaN(p) ? undefined : p; }
    case 'date': return isEmpty(raw) ? undefined : String(raw).trim();
    case 'datetime': {
      if (isEmpty(raw)) return undefined;
      const s = String(raw).trim();
      if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s)) return s; // already an instant
      const d = new Date(s.replace(' ', 'T'));
      return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
    }
    case 'switch': return raw === undefined ? undefined : Boolean(raw);
    case 'select': case 'lookup': return isEmpty(raw) ? undefined : String(raw);
    case 'multiselect': case 'lookupMulti': return isEmpty(raw) ? undefined : (raw as unknown[]).map(String);
    case 'lines': {
      const rows = (raw as Values[] | undefined ?? [])
        .filter((r) => !rowIsBlank(r))
        .map((r) => buildFieldsBody(f.item, r))
        .filter((o) => Object.keys(o).length > 0);
      return rows.length ? rows : undefined;
    }
    case 'file': return undefined; // attached separately for multipart forms
    default: return undefined;
  }
}

function buildFieldsBody(fields: FieldDef[], values: Values): Values {
  const body: Values = {};
  for (const f of fields) {
    if (!visible(f, values)) continue;
    const v = coerceField(f, values[f.name]);
    if (v !== undefined) setPath(body, f.name, v);
  }
  return body;
}

/** The exact JSON body to send for a form given what the user entered. */
export function buildBody(form: Pick<FormDef, 'fields' | 'toBody'>, values: Values, item?: unknown): any {
  const body = buildFieldsBody(form.fields, values);
  return form.toBody ? form.toBody(body, item) : body;
}

/** For query-string filters: same coercion, flat keys, no nesting, no money conversion surprises. */
export function buildQuery(fields: FieldDef[], values: Values): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    const v = coerceField(f, values[f.name]);
    if (v === undefined || v === false) continue;
    out[f.name] = Array.isArray(v) ? v.join(',') : String(v);
  }
  return out;
}

/** The file field (if any) and its picked file, for multipart submission. */
export function pickedFile(form: Pick<FormDef, 'fields'>, values: Values): { field: string; file: any } | null {
  const f = form.fields.find((x) => x.kind === 'file');
  return f && values[f.name] ? { field: f.name, file: values[f.name] } : null;
}
