/** Turns API records into readable label/value rows when a detail screen has no explicit `sections`. Pure & unit-tested. */
import { formatDate, formatDateTime, formatMoney, guessTitle, humanize, isDateOnly, looksLikeInstant, statusTone } from '../lib/format';
import type { Tone } from '../lib/format';
import type { DetailField, DetailSection } from './types';

const HIDDEN = new Set(['_id', 'id', '__v', 'schoolId', 'passwordHash', 'tokenHash', 'secret', 'createdBy', 'updatedBy', 'deletedAt', 'isDeleted']);
const MONEY_KEY = /(Minor|Paise)$/;

export type Rendered = { text: string; tone?: Tone; status?: boolean };

export function renderValue(value: any, format: DetailField['format'] = 'text', key = ''): Rendered {
  if (value === null || value === undefined || value === '') return { text: '—' };
  switch (format) {
    case 'money': return { text: formatMoney(Number(value)) };
    case 'date': return { text: formatDate(value) };
    case 'datetime': return { text: formatDateTime(value) };
    case 'bool': return { text: value ? 'Yes' : 'No' };
    case 'status': return { text: humanize(String(value)), tone: statusTone(value), status: true };
    case 'list': return { text: Array.isArray(value) ? (value.map((v) => (typeof v === 'object' ? guessTitle(v) : String(v))).join(', ') || '—') : String(value) };
    default: break;
  }
  if (typeof value === 'boolean') return { text: value ? 'Yes' : 'No' };
  if (typeof value === 'number') return { text: MONEY_KEY.test(key) ? formatMoney(value) : String(value) };
  if (typeof value === 'string') {
    if (key === 'status' || key.endsWith('Status')) return { text: humanize(value), tone: statusTone(value), status: true };
    if (isDateOnly(value)) return { text: formatDate(value) };
    if (looksLikeInstant(value)) return { text: formatDateTime(value) };
    return { text: value };
  }
  if (Array.isArray(value)) return { text: value.length ? value.map((v) => (typeof v === 'object' && v !== null ? guessTitle(v) : String(v))).join(', ') : '—' };
  if (typeof value === 'object') return { text: guessTitle(value) };
  return { text: String(value) };
}

/** Best-effort sections for a record: scalars first, then nested objects/arrays. */
export function autoSections(d: any): DetailSection[] {
  if (!d || typeof d !== 'object') return [];
  const scalars: DetailField[] = [];
  const nested: DetailSection[] = [];
  for (const [key, value] of Object.entries(d)) {
    if (HIDDEN.has(key) || value === undefined) continue;
    if (value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value as object).length > 1) {
      const inner: DetailField[] = Object.entries(value as object)
        .filter(([k, v]) => !HIDDEN.has(k) && v !== undefined && (v === null || typeof v !== 'object'))
        .map(([k]) => ({ label: humanize(k), value: (r: any) => r?.[key]?.[k], format: undefined }));
      if (inner.length) { nested.push({ title: humanize(key), fields: inner }); continue; }
    }
    if (Array.isArray(value) && value.length && typeof value[0] === 'object') continue; // long object lists are not useful flattened
    scalars.push({ label: humanize(key), value: (r: any) => r?.[key] });
  }
  return [{ fields: scalars }, ...nested];
}
