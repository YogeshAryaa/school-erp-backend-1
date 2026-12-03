import { rupeesToPaise } from '../../lib/format';

export const OFFLINE_METHODS = ['cash', 'bank_transfer', 'cheque', 'upi_offline', 'card_offline', 'other'] as const;
export const NEEDS_REFERENCE = ['bank_transfer', 'cheque', 'upi_offline', 'card_offline'];
export type OpenInvoice = { id: string; balancePaise: number };

/** Spreads a received amount over the chosen invoices in the order given; anything left stays as an advance. */
export function allocate(amountPaise: number, invoices: OpenInvoice[]): { invoiceId: string; amountPaise: number }[] {
  let left = amountPaise; const out: { invoiceId: string; amountPaise: number }[] = [];
  for (const inv of invoices) { if (left <= 0) break; const take = Math.min(left, inv.balancePaise); if (take > 0) { out.push({ invoiceId: inv.id, amountPaise: take }); left -= take; } }
  return out;
}

export function amountProblem(rupees: string): { paise?: number; error?: string } {
  const n = Number(rupees.replace(/,/g, ''));
  if (!rupees.trim() || !Number.isFinite(n) || n <= 0) return { error: 'Enter the amount received' };
  const paise = rupeesToPaise(n);
  if (paise > 1_000_000_000) return { error: 'Amount is too large' };
  return { paise };
}

export type ManualInput = { studentId: string; method: (typeof OFFLINE_METHODS)[number]; amountPaise: number; reference: string; receivedOn: string; note: string; invoices: OpenInvoice[] };
/** Body for POST /payments/manual. Reference is required for non-cash methods (the server checks too). */
export function buildManualPayment(i: ManualInput) {
  const body: { studentId: string; method: string; amountPaise: number; reference?: string; receivedOn?: string; note?: string; allocations?: { invoiceId: string; amountPaise: number }[] } = { studentId: i.studentId, method: i.method, amountPaise: i.amountPaise };
  if (i.reference.trim()) body.reference = i.reference.trim().slice(0, 60);
  if (i.receivedOn.trim()) body.receivedOn = i.receivedOn.trim();
  if (i.note.trim()) body.note = i.note.trim().slice(0, 300);
  const allocations = allocate(i.amountPaise, i.invoices);
  if (allocations.length) body.allocations = allocations;
  return body;
}
export const referenceProblem = (method: string, reference: string): string | undefined => (NEEDS_REFERENCE.includes(method) && reference.trim().length < 3 ? 'A reference (cheque / UTR / transaction number) is required' : undefined);
