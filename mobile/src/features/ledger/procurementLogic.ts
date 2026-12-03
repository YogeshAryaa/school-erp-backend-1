/**
 * Pure procurement helpers. Amounts are integer paise; quantities are whole numbers. The arithmetic mirrors the backend's
 * rules.js (tests compare them), but the server stays the authority and re-checks everything.
 */
export const GST_OPTIONS = [{ value: '0', label: 'No GST' }, { value: '500', label: '5%' }, { value: '1200', label: '12%' }, { value: '1800', label: '18%' }, { value: '2800', label: '28%' }];

export const taxOf = (amountMinor: number, taxBp: number) => Math.floor((amountMinor * taxBp + 5000) / 10000);
export const lineTotals = (quantity: number, unitPriceMinor: number, taxBp: number) => { const amountMinor = quantity * unitPriceMinor; const taxMinor = taxOf(amountMinor, taxBp); return { amountMinor, taxMinor, totalMinor: amountMinor + taxMinor }; };
export const sumLines = (lines: { quantity: number; unitPriceMinor: number; taxBp: number }[]) => lines.reduce((s, l) => s + lineTotals(l.quantity, l.unitPriceMinor, l.taxBp).totalMinor, 0);

/** Text typed by a person -> whole number, or undefined when it is not one. */
export const wholeNumber = (t: string | number | undefined): number | undefined => { const s = String(t ?? '').replace(/,/g, '').trim(); return /^\d+$/.test(s) ? Number(s) : undefined; };
/** Rupees typed by a person ("1,250.50") -> paise, or undefined. */
export const rupeeText = (t: string | number | undefined): number | undefined => { const s = String(t ?? '').replace(/[,₹\s]/g, ''); if (!/^\d+(\.\d{1,2})?$/.test(s)) return undefined; const [r, p = ''] = s.split('.'); return Number(r) * 100 + Number((p + '00').slice(0, 2)); };

// ---------------------------------------------------------------- purchase order
export type ReqItem = { lineNo?: number; itemId?: string | null; description?: string; unit?: string; quantity?: number; estimatedUnitPriceMinor?: number };
export type OrderRow = { itemId?: string; description: string; unit: string; quantity: string; price: string; taxBp: string; assetCategory?: string; usefulLifeMonths?: string };

/** The order starts as a copy of the approved request: same items, quantities and estimated prices, tax to be chosen. */
export const rowsFromRequisition = (items: ReqItem[] | undefined): OrderRow[] => (items ?? []).map((i) => ({ ...(i.itemId ? { itemId: String(i.itemId) } : {}), description: i.description ?? '', unit: i.unit ?? '', quantity: String(i.quantity ?? ''), price: ((i.estimatedUnitPriceMinor ?? 0) / 100).toFixed(2), taxBp: '0' }));

export const orderProblem = (v: { requisitionId?: string; vendorId?: string; rows: OrderRow[] }): string | undefined => {
  if (!v.requisitionId) return 'Choose the approved request';
  if (!v.vendorId) return 'Choose the vendor';
  if (!v.rows.length) return 'The order needs at least one line';
  for (const [i, r] of v.rows.entries()) {
    if (!r.description.trim() || !r.unit.trim()) return `Line ${i + 1}: description and unit are needed`;
    if (!wholeNumber(r.quantity) || wholeNumber(r.quantity)! < 1) return `Line ${i + 1}: quantity must be a whole number, at least 1`;
    if (rupeeText(r.price) === undefined) return `Line ${i + 1}: enter the price in rupees`;
    if (r.assetCategory?.trim() && !wholeNumber(r.usefulLifeMonths)) return `Line ${i + 1}: an asset needs its useful life in months`;
  }
  return undefined;
};
export const orderBody = (v: { requisitionId: string; vendorId: string; expectedDate?: string; terms?: string; deliveryLocation?: string; rows: OrderRow[] }) => ({
  requisitionId: v.requisitionId, vendorId: v.vendorId,
  ...(v.expectedDate?.trim() ? { expectedDate: v.expectedDate.trim() } : {}), ...(v.terms?.trim() ? { terms: v.terms.trim() } : {}), ...(v.deliveryLocation?.trim() ? { deliveryLocation: v.deliveryLocation.trim() } : {}),
  lines: v.rows.map((r) => ({ ...(r.itemId ? { itemId: r.itemId } : {}), description: r.description.trim(), unit: r.unit.trim(), quantity: wholeNumber(r.quantity)!, unitPriceMinor: rupeeText(r.price)!, taxBp: Number(r.taxBp) || 0,
    ...(r.assetCategory?.trim() ? { asset: { category: r.assetCategory.trim(), usefulLifeMonths: wholeNumber(r.usefulLifeMonths)! } } : {}) })),
});

// ---------------------------------------------------------------- goods receipt
export type PoLine = { lineNo: number; description?: string; unit?: string; quantity?: number; unitPriceMinor?: number; taxBp?: number; remainingQty?: number; acceptedQty?: number; billedQty?: number; billableQty?: number };
export type ReceiptRow = { poLineNo: number; received: string; rejected: string; reason: string };

/** Rows start empty for every line that still has something to receive. */
export const receiptRowsFor = (lines: PoLine[] | undefined): ReceiptRow[] => (lines ?? []).filter((l) => (l.remainingQty ?? 0) > 0).map((l) => ({ poLineNo: l.lineNo, received: '', rejected: '', reason: '' }));
const filled = (r: ReceiptRow) => r.received.trim() !== '' || r.rejected.trim() !== '';
export const receiptProblem = (poLines: PoLine[] | undefined, rows: ReceiptRow[], receivedDate?: string): string | undefined => {
  if (!receivedDate) return 'Enter the date received';
  const used = rows.filter(filled);
  if (!used.length) return 'Enter the quantity received on at least one line';
  for (const r of used) {
    const po = (poLines ?? []).find((l) => l.lineNo === r.poLineNo); const rec = wholeNumber(r.received); const rej = wholeNumber(r.rejected || '0');
    if (!po) return `Line ${r.poLineNo} is not on the order`;
    if (rec === undefined || rec < 1) return `Line ${r.poLineNo}: received must be a whole number, at least 1`;
    if (rej === undefined) return `Line ${r.poLineNo}: rejected must be a whole number`;
    if (rej > rec) return `Line ${r.poLineNo}: rejected cannot be more than received`;
    if (rec > (po.remainingQty ?? 0)) return `Line ${r.poLineNo}: only ${po.remainingQty ?? 0} more can be received`;
    if (rej > 0 && r.reason.trim().length < 1) return `Line ${r.poLineNo}: say why items were rejected`;
  }
  return undefined;
};
/** Accepted = received - rejected, so "accepted plus rejected equals received" always holds. */
export const receiptBody = (v: { purchaseOrderId: string; receivedDate: string; deliveryNoteNo?: string; notes?: string; rows: ReceiptRow[] }) => ({
  purchaseOrderId: v.purchaseOrderId, receivedDate: v.receivedDate, ...(v.deliveryNoteNo?.trim() ? { deliveryNoteNo: v.deliveryNoteNo.trim() } : {}), ...(v.notes?.trim() ? { notes: v.notes.trim() } : {}),
  lines: v.rows.filter(filled).map((r) => { const rec = wholeNumber(r.received)!; const rej = wholeNumber(r.rejected || '0')!; return { poLineNo: r.poLineNo, receivedQty: rec, acceptedQty: rec - rej, rejectedQty: rej, ...(rej > 0 && r.reason.trim() ? { rejectionReason: r.reason.trim().slice(0, 300) } : {}) }; }),
});

// ---------------------------------------------------------------- vendor invoice
export type InvoiceRow = { poLineNo: number; quantity: string; price: string; taxBp: string };
/** Start from what can still be billed (accepted and not yet billed) at the order's price and tax. */
export const invoiceRowsFor = (lines: PoLine[] | undefined): InvoiceRow[] => (lines ?? []).filter((l) => ((l.acceptedQty ?? 0) - (l.billedQty ?? 0)) > 0).map((l) => ({ poLineNo: l.lineNo, quantity: String((l.acceptedQty ?? 0) - (l.billedQty ?? 0)), price: ((l.unitPriceMinor ?? 0) / 100).toFixed(2), taxBp: String(l.taxBp ?? 0) }));
export const invoiceLines = (rows: InvoiceRow[]) => rows.filter((r) => r.quantity.trim() !== '').map((r) => ({ poLineNo: r.poLineNo, quantity: wholeNumber(r.quantity) ?? 0, unitPriceMinor: rupeeText(r.price) ?? 0, taxBp: Number(r.taxBp) || 0 }));
export const invoiceProblem = (v: { purchaseOrderId?: string; number: string; invoiceDate?: string; declared: string; rows: InvoiceRow[] }): string | undefined => {
  if (!v.purchaseOrderId) return 'Choose the purchase order';
  if (!v.number.trim()) return "Enter the vendor's invoice number";
  if (!v.invoiceDate) return 'Enter the invoice date';
  if (rupeeText(v.declared) === undefined) return 'Enter the invoice total printed on the bill, in rupees';
  const used = v.rows.filter((r) => r.quantity.trim() !== '');
  if (!used.length) return 'Enter the quantity billed on at least one line';
  for (const r of used) { if (!wholeNumber(r.quantity) || wholeNumber(r.quantity)! < 1) return `Line ${r.poLineNo}: quantity must be a whole number, at least 1`; if (rupeeText(r.price) === undefined) return `Line ${r.poLineNo}: enter the unit price in rupees`; }
  return undefined;
};
export const invoiceBody = (v: { purchaseOrderId: string; number: string; invoiceDate: string; dueDate?: string; declared: string; rows: InvoiceRow[] }) => ({
  purchaseOrderId: v.purchaseOrderId, vendorInvoiceNumber: v.number.trim(), invoiceDate: v.invoiceDate, ...(v.dueDate?.trim() ? { dueDate: v.dueDate.trim() } : {}), declaredTotalMinor: rupeeText(v.declared)!, lines: invoiceLines(v.rows),
});

// ---------------------------------------------------------------- approvals and misc forms
export type Level = 0 | 1 | 2 | 3;
export const heldLevel = (can: (code: string) => boolean): Level => ([3, 2, 1] as const).find((n) => can(`procurement.approvals.level${n}`)) ?? 0;
/** Whether to show approve/return/reject: the server also refuses the maker and amounts above the held level. */
export const canDecide = (req: { status?: string; requiredLevel?: number; createdBy?: string } | undefined, held: Level, me?: string) => req?.status === 'submitted' && held >= (req.requiredLevel ?? 1) && (!me || String(req.createdBy) !== me);

/** Vendor form: nested contact and bank only when something was typed; GSTIN/PAN shouted into upper case as the server does. */
export const vendorToBody = (b: any) => {
  const out: any = { ...b };
  for (const k of ['gstin', 'pan']) if (typeof out[k] === 'string') out[k] = out[k].toUpperCase();
  if (out.bank && typeof out.bank === 'object') { out.bank = { ...out.bank, ...(out.bank.ifsc ? { ifsc: String(out.bank.ifsc).toUpperCase() } : {}) }; if (!Object.values(out.bank).some((x) => x !== '' && x !== undefined)) delete out.bank; }
  if (Array.isArray(out.categories) && !out.categories.length) delete out.categories;
  if (out.contactName || out.contactPhone || out.contactEmail) out.contacts = [{ name: out.contactName, ...(out.contactPhone ? { phone: out.contactPhone } : {}), ...(out.contactEmail ? { email: out.contactEmail } : {}) }];
  delete out.contactName; delete out.contactPhone; delete out.contactEmail;
  return out;
};
