/** Display helpers. The API stores money as integer paise and dates as ISO strings. */

export const rupeesToPaise = (rupees: number | string): number => {
  const n = typeof rupees === 'string' ? Number(rupees.replace(/[₹,\s]/g, '')) : rupees;
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 100);
};

export const paiseToRupees = (paise: number): number => paise / 100;

/** 123456 paise -> "₹1,234.56" (Indian digit grouping). Whole rupees drop the decimals. */
export function formatMoney(paise: number | null | undefined): string {
  if (paise === null || paise === undefined || Number.isNaN(Number(paise))) return '—';
  const negative = Number(paise) < 0;
  const abs = Math.abs(Math.round(Number(paise)));
  const rupees = Math.floor(abs / 100);
  const fraction = abs % 100;
  const digits = String(rupees);
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  const text = fraction ? `${grouped}.${String(fraction).padStart(2, '0')}` : grouped;
  return `${negative ? '-' : ''}₹${text}`;
}

const pad = (n: number) => String(n).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-04-01" or an ISO instant -> "1 Apr 2026". Date-only strings are not shifted by time zone. */
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    return `${d} ${MONTHS[m - 1]} ${y}`;
  }
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return `${formatDate(d)}, ${formatTime(d)}`;
}

export const todayISO = (now: Date = new Date()): string => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

export const isDateOnly = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
export const isTimeOfDay = (s: unknown): s is string => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
export const looksLikeInstant = (s: unknown): s is string => typeof s === 'string' && ISO_INSTANT.test(s);

/** "invoice_overdue" / "inProgress" -> "Invoice overdue" / "In progress" */
export function humanize(key: string): string {
  if (!key) return '';
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info';

const SUCCESS = new Set(['active', 'approved', 'paid', 'present', 'completed', 'complete', 'posted', 'published', 'verified', 'issued', 'resolved', 'closed', 'accepted', 'matched', 'received', 'done', 'cleared', 'enrolled', 'granted', 'open', 'valid', 'generated', 'returned', 'checked_in', 'on_time']);
const WARNING = new Set(['pending', 'submitted', 'draft', 'partial', 'partially_paid', 'partially_received', 'in_review', 'under_review', 'awaiting_parts', 'scheduled', 'late', 'on_hold', 'paused', 'in_progress', 'started', 'assigned', 'triaged', 'consent_pending', 'not_started', 'validated', 'requested', 'half_day', 'expiring']);
const DANGER = new Set(['rejected', 'cancelled', 'canceled', 'void', 'voided', 'overdue', 'absent', 'failed', 'denied', 'reversed', 'revoked', 'lost', 'disabled', 'blocked', 'withdrawn', 'terminated', 'expired', 'escalated', 'consent_withdrawn', 'no_show', 'no-show', 'disposed', 'retired']);

/** Maps a workflow status string to a badge tone. Unknown statuses are neutral. */
export function statusTone(status: unknown): Tone {
  const s = String(status ?? '').toLowerCase().replace(/[\s-]+/g, '_');
  if (SUCCESS.has(s)) return 'success';
  if (DANGER.has(s)) return 'danger';
  if (WARNING.has(s)) return 'warning';
  return 'neutral';
}

/** Best-effort one-line label for any record, used when a screen has no explicit title mapping. */
export function guessTitle(r: any): string {
  if (r === null || r === undefined) return '—';
  if (typeof r !== 'object') return String(r);
  const fullName = [r.firstName, r.lastName].filter(Boolean).join(' ');
  const candidates = [r.name, fullName, r.title, r.displayName, r.number, r.voucherNumber, r.invoiceNumber, r.admissionNumber, r.code, r.subject, r.label, r.registrationNumber, r.employeeId, r.identifier, r.email];
  for (const c of candidates) if (typeof c === 'string' && c.trim()) return c;
  return String(r.id ?? r._id ?? '—');
}

export const getId = (r: any): string => String(r?.id ?? r?._id ?? '');

/** Reads a dotted path ("a.b.0.c") from an object. */
export function getPath(obj: any, path: string): any {
  return path.split('.').reduce((acc, k) => (acc === null || acc === undefined ? undefined : acc[k]), obj);
}

/** Builds a query string, skipping empty values. Arrays become repeated keys. */
export function toQuery(q?: Record<string, unknown>): string {
  if (!q) return '';
  const parts: string[] = [];
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) { for (const x of v) parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(x))}`); continue; }
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}
