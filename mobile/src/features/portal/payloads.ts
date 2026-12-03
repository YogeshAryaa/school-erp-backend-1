import { rupeesToPaise } from '../../lib/format';

/** Pure body builders for the portal's hand-written screens (validated against the real Zod schemas in tests). */

export type CheckoutItem = { invoiceId: string; amountPaise?: number };

/** Portal checkout body: the student comes from the URL, never the body (`studentId` would be rejected). */
export function buildCheckoutPayload(items: CheckoutItem[]): { items: CheckoutItem[] } {
  return { items: items.map((i) => (i.amountPaise ? { invoiceId: i.invoiceId, amountPaise: Math.round(i.amountPaise) } : { invoiceId: i.invoiceId })) };
}

export const CERTIFICATE_TYPES = ['bonafide', 'character', 'transfer', 'study'] as const;
export function buildCertificateRequest(certificateType: string, purpose: string): { certificateType: string; purpose?: string } {
  const body: { certificateType: string; purpose?: string } = { certificateType };
  if (purpose.trim()) body.purpose = purpose.trim().slice(0, 200);
  return body;
}

export const buildBookingPayload = (slotId: string, topic: string): { slotId: string; topic?: string } => (topic.trim() ? { slotId, topic: topic.trim().slice(0, 300) } : { slotId });
export const buildCancelPayload = (reason: string): { reason?: string } => (reason.trim() ? { reason: reason.trim().slice(0, 500) } : {});
export const buildHomeworkText = (text: string): { text: string } => ({ text: text.trim().slice(0, 5000) });

/** Amount typed in rupees → paise for a part-payment. Returns undefined when blank (= pay the whole balance). */
export function partAmountPaise(input: string, balancePaise: number): { paise?: number; error?: string } {
  if (!input.trim()) return {};
  const n = Number(input.replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0) return { error: 'Enter a valid amount' };
  const paise = rupeesToPaise(n);
  if (paise > balancePaise) return { error: 'Amount is more than the balance' };
  return { paise };
}

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const dayName = (n: unknown): string => (typeof n === 'number' && n >= 0 && n <= 7 ? DAY_NAMES[n % 7] : '—');
