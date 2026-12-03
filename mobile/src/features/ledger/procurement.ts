import type { ActionDef, FieldDef, ModuleDef } from '../../engine/types';
import { opts } from '../../engine/types';
import { departmentSource } from '../people/staff';
import { formatDate, formatMoney, humanize, statusTone } from '../../lib/format';
import { EnterBillScreen, NewOrderScreen, ReceiveGoodsScreen, procVendorSource } from './procurementScreens';
import { GST_OPTIONS, vendorToBody } from './procurementLogic';

const badge = (s: any) => (s ? { text: humanize(String(s)), tone: statusTone(s) } : undefined);
const idOf = (d: any) => d?._id ?? d?.id;
const d10 = (v: any) => (v ? String(v).slice(0, 10) : '');
const money = (v: any) => (v == null ? undefined : formatMoney(v));
const comment = (required: boolean): FieldDef => ({ kind: 'textarea', name: 'comment', label: required ? 'Why (required)' : 'Comment (optional)', required, minLength: required ? 5 : undefined, maxLength: 500 });
const reasonField: FieldDef = { kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 5, maxLength: 500 };

const reqItems: FieldDef = { kind: 'lines', name: 'items', label: 'Items needed', required: true, minItems: 1, itemLabel: 'Item', item: [
  { kind: 'text', name: 'description', label: 'What is needed', required: true, maxLength: 200 }, { kind: 'integer', name: 'quantity', label: 'Quantity', required: true, min: 1 },
  { kind: 'text', name: 'unit', label: 'Unit (nos, box, kg…)', required: true, maxLength: 20 }, { kind: 'money', name: 'estimatedUnitPriceMinor', label: 'Estimated price per unit', required: true }] };
const reqFields: FieldDef[] = [
  { kind: 'textarea', name: 'purpose', label: 'Purpose', required: true, minLength: 5, maxLength: 500 }, { kind: 'date', name: 'requiredBy', label: 'Needed by', required: true },
  { kind: 'lookup', name: 'departmentId', label: 'Department', source: departmentSource }, { kind: 'text', name: 'budgetHead', label: 'Budget head', maxLength: 60 }, reqItems,
];

const vendorFields: FieldDef[] = [
  { kind: 'text', name: 'name', label: 'Vendor name', required: true, minLength: 2, maxLength: 120 }, { kind: 'text', name: 'legalName', label: 'Legal name', maxLength: 160 },
  { kind: 'text', name: 'gstin', label: 'GSTIN', maxLength: 15 }, { kind: 'text', name: 'pan', label: 'PAN', maxLength: 10 }, { kind: 'integer', name: 'paymentTermsDays', label: 'Payment terms (days)', min: 0, max: 365 },
  { kind: 'text', name: 'contactName', label: 'Contact person', maxLength: 80 }, { kind: 'phone', name: 'contactPhone', label: 'Contact phone' }, { kind: 'email', name: 'contactEmail', label: 'Contact email' },
  { kind: 'text', name: 'address.line1', label: 'Address', maxLength: 200 }, { kind: 'text', name: 'address.city', label: 'City', maxLength: 80 }, { kind: 'text', name: 'address.state', label: 'State', maxLength: 80 }, { kind: 'text', name: 'address.pincode', label: 'Pincode', maxLength: 6 },
  { kind: 'textarea', name: 'notes', label: 'Notes', maxLength: 500 },
];
const bankFields: FieldDef[] = [
  { kind: 'text', name: 'bank.accountName', label: 'Account holder', maxLength: 100 }, { kind: 'text', name: 'bank.accountNumber', label: 'Account number', maxLength: 20 }, { kind: 'text', name: 'bank.ifsc', label: 'IFSC', maxLength: 11 },
  { kind: 'text', name: 'bank.bankName', label: 'Bank', maxLength: 80 }, { kind: 'text', name: 'bank.branch', label: 'Branch', maxLength: 80 },
];
const hist = (d: any) => (d?.history ?? []).map((h: any) => `${formatDate(h.at)} · ${humanize(h.status ?? '')}${h.note ? ` · ${h.note}` : ''}`);
const levelText = (d: any) => (d?.requiredLevel ? `Level ${d.requiredLevel}` : undefined);

const requisitionRow = { title: (r: any) => r?.number ?? 'Request', subtitle: (r: any) => r?.purpose, meta: (r: any) => `Needed by ${formatDate(r?.requiredBy)}`, amount: (r: any) => r?.totalMinor, badge: (r: any) => badge(r?.status) };

const approvalActions: ActionDef[] = [
  { key: 'approve', label: 'Approve', method: 'POST', path: (d) => `/purchase-requisitions/${idOf(d)}/approve`, when: (d) => d?.status === 'submitted', form: { title: 'Approve request', fields: [comment(false)] } },
  { key: 'return', label: 'Send back for changes', method: 'POST', path: (d) => `/purchase-requisitions/${idOf(d)}/return`, when: (d) => d?.status === 'submitted', tone: 'secondary', form: { title: 'Send back', fields: [comment(true)] } },
  { key: 'reject', label: 'Reject', method: 'POST', path: (d) => `/purchase-requisitions/${idOf(d)}/reject`, when: (d) => d?.status === 'submitted', tone: 'danger', form: { title: 'Reject request', submitLabel: 'Reject', fields: [comment(true)] } },
];

export const procurement: ModuleDef = {
  key: 'procurement', title: 'Purchasing', icon: 'cart-outline', blurb: 'Vendors, orders, receipts and bills.', featured: true,
  screens: [
    {
      kind: 'resource', id: 'requisitions', title: 'Purchase requests', icon: 'document-text-outline', permission: 'procurement.requisitions.read',
      list: { path: '/purchase-requisitions', select: (d) => d?.requisitions ?? [], searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['draft', 'submitted', 'returned', 'approved', 'rejected', 'ordered', 'cancelled']) }, { kind: 'select', name: 'mine', label: 'Whose', options: [{ value: 'true', label: 'Only mine' }] }], row: requisitionRow },
      create: { path: '/purchase-requisitions', permission: 'procurement.requisitions.create', label: 'New request', form: { title: 'New purchase request', fields: [...reqFields, { kind: 'switch', name: 'submit', label: 'Send for approval now', help: 'Off keeps it as a draft you can edit' }] } },
      detail: { path: (id) => `/purchase-requisitions/${id}`, select: (d) => d?.requisition ?? d, title: (d) => d?.number ?? 'Request', subtitle: (d) => d?.purpose, badge: (d) => badge(d?.status),
        sections: [
          { fields: [{ label: 'Total', value: (d) => money(d?.totalMinor) }, { label: 'Needed by', value: (d) => d?.requiredBy, format: 'date' }, { label: 'Budget head', value: (d) => d?.budgetHead }, { label: 'Approval needed', value: levelText }, { label: 'Decision', value: (d) => d?.decision ? `${d.decision.comment ?? 'Decided'} (level ${d.decision.level ?? '—'}, ${formatDate(d.decision.at)})` : undefined }] },
          { title: 'Items', fields: [{ label: 'Lines', value: (d) => (d?.items ?? []).map((i: any) => `${i.quantity} ${i.unit} · ${i.description} · ${formatMoney(i.estimatedAmountMinor)}`), format: 'list' }] },
          { title: 'History', fields: [{ label: 'Steps', value: hist, format: 'list' }] },
        ],
        edit: { permission: 'procurement.requisitions.create', path: (d) => `/purchase-requisitions/${idOf(d)}`, form: { title: 'Edit request', fields: reqFields, initial: (d) => ({ purpose: d?.purpose ?? '', requiredBy: d10(d?.requiredBy), departmentId: d?.departmentId ?? '', budgetHead: d?.budgetHead ?? '', items: (d?.items ?? []).map((i: any) => ({ description: i.description, quantity: String(i.quantity), unit: i.unit, estimatedUnitPriceMinor: (i.estimatedUnitPriceMinor / 100).toFixed(2) })) }) } },
        actions: [
          { key: 'submit', label: 'Send for approval', method: 'POST', path: (d) => `/purchase-requisitions/${idOf(d)}/submit`, permission: 'procurement.requisitions.create', when: (d) => ['draft', 'returned'].includes(d?.status), confirm: 'Send this request for approval?' },
          ...approvalActions,
          { key: 'cancel', label: 'Cancel request', method: 'POST', path: (d) => `/purchase-requisitions/${idOf(d)}/cancel`, permission: 'procurement.requisitions.create', when: (d) => ['draft', 'returned', 'approved'].includes(d?.status), tone: 'danger', confirm: 'Cancel this request?' },
        ] },
    },
    {
      kind: 'resource', id: 'approvals', title: 'Waiting for my approval', icon: 'checkmark-circle-outline', blurb: 'Requests at or below your approval level', permission: 'procurement.approvals.level1',
      list: { path: '/purchase-requisitions', query: { awaiting: 'me' }, select: (d) => d?.requisitions ?? [], row: requisitionRow },
      detail: { path: (id) => `/purchase-requisitions/${id}`, select: (d) => d?.requisition ?? d, title: (d) => d?.number ?? 'Request', subtitle: (d) => d?.purpose, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Total', value: (d) => money(d?.totalMinor) }, { label: 'Needed by', value: (d) => d?.requiredBy, format: 'date' }, { label: 'Approval needed', value: levelText }] }, { title: 'Items', fields: [{ label: 'Lines', value: (d) => (d?.items ?? []).map((i: any) => `${i.quantity} ${i.unit} · ${i.description} · ${formatMoney(i.estimatedAmountMinor)}`), format: 'list' }] }],
        actions: approvalActions },
    },
    {
      kind: 'resource', id: 'vendors', title: 'Vendors', icon: 'storefront-outline', permission: 'procurement.vendors.read',
      list: { path: '/vendors', select: (d) => d?.vendors ?? [], searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'inactive', 'blocked']) }], row: { title: (r) => r?.name ?? 'Vendor', subtitle: (r) => [r?.code, r?.gstin].filter(Boolean).join(' · '), meta: (r) => (r?.categories ?? []).join(', '), badge: (r) => badge(r?.status) } },
      create: { path: '/vendors', permission: 'procurement.vendors.manage', label: 'Add vendor', form: { title: 'Add a vendor', toBody: vendorToBody, fields: [...vendorFields, ...bankFields] } },
      detail: { path: (id) => `/vendors/${id}`, select: (d) => d?.vendor ?? d, title: (d) => d?.name ?? 'Vendor', subtitle: (d) => d?.code, badge: (d) => badge(d?.status),
        sections: [
          { fields: [{ label: 'Legal name', value: (d) => d?.legalName }, { label: 'GSTIN', value: (d) => d?.gstin }, { label: 'PAN', value: (d) => d?.pan }, { label: 'Payment terms', value: (d) => (d?.paymentTermsDays != null ? `${d.paymentTermsDays} days` : undefined) }, { label: 'Contacts', value: (d) => (d?.contacts ?? []).map((c: any) => [c.name, c.phone, c.email].filter(Boolean).join(' · ')), format: 'list' }, { label: 'Address', value: (d) => [d?.address?.line1, d?.address?.city, d?.address?.state, d?.address?.pincode].filter(Boolean).join(', ') }] },
          { title: 'Bank', fields: [{ label: 'On file', value: (d) => d?.hasBank, format: 'bool' }, { label: 'Account holder', value: (d) => d?.bank?.accountName }, { label: 'IFSC', value: (d) => d?.bank?.ifsc }, { label: 'Bank', value: (d) => d?.bank?.bankName }] },
        ],
        edit: { permission: 'procurement.vendors.manage', path: (d) => `/vendors/${idOf(d)}`, form: { title: 'Edit vendor', toBody: vendorToBody, fields: vendorFields.filter((f) => !['gstin', 'pan'].includes(f.name)).concat(vendorFields.filter((f) => ['gstin', 'pan'].includes(f.name))), initial: (d) => ({ name: d?.name ?? '', legalName: d?.legalName ?? '', gstin: d?.gstin ?? '', pan: d?.pan ?? '', paymentTermsDays: d?.paymentTermsDays != null ? String(d.paymentTermsDays) : '', contactName: d?.contacts?.[0]?.name ?? '', contactPhone: d?.contacts?.[0]?.phone ?? '', contactEmail: d?.contacts?.[0]?.email ?? '', 'address.line1': d?.address?.line1 ?? '', 'address.city': d?.address?.city ?? '', 'address.state': d?.address?.state ?? '', 'address.pincode': d?.address?.pincode ?? '', notes: d?.notes ?? '' }) } },
        actions: [{ key: 'doc', label: 'Attach a document', method: 'POST', path: (d) => `/vendors/${idOf(d)}/documents`, permission: 'procurement.vendors.manage', tone: 'secondary', form: { title: 'Attach a document', multipart: true, fields: [{ kind: 'file', name: 'file', label: 'Photo or PDF', required: true, accept: 'any' }, { kind: 'select', name: 'category', label: 'Type', options: opts(['attachment', 'invoice', 'agreement', 'tax_certificate', 'bank_proof', 'other']), default: 'attachment' }] } }, { key: 'status', label: 'Change status', method: 'POST', path: (d) => `/vendors/${idOf(d)}/status`, permission: 'procurement.vendors.manage', tone: 'secondary', form: { title: 'Change vendor status', fields: [{ kind: 'select', name: 'status', label: 'Status', required: true, options: opts(['active', 'inactive', 'blocked']) }, { kind: 'textarea', name: 'reason', label: 'Reason', maxLength: 500 }] } }] },
    },
    { kind: 'custom', id: 'new-order', title: 'New purchase order', icon: 'add-circle-outline', blurb: 'From an approved request', permission: 'procurement.orders.create', component: NewOrderScreen },
    {
      kind: 'resource', id: 'orders', title: 'Purchase orders', icon: 'receipt-outline', permission: 'procurement.orders.read',
      list: { path: '/purchase-orders', select: (d) => d?.orders ?? [], searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['draft', 'issued', 'partially_received', 'received', 'closed', 'cancelled']) }, { kind: 'lookup', name: 'vendorId', label: 'Vendor', source: procVendorSource }], row: { title: (r) => r?.number ?? 'Order', subtitle: (r) => (r?.expectedDate ? `Expected ${formatDate(r.expectedDate)}` : undefined), amount: (r) => r?.totalMinor, badge: (r) => badge(r?.status) } },
      detail: { path: (id) => `/purchase-orders/${id}`, select: (d) => ({ ...(d?.order ?? {}), vendorName: d?.vendor?.name, requisitionNumber: d?.requisition?.number, receiptNumbers: (d?.receipts ?? []).map((r: any) => r.number), invoiceNumbers: (d?.invoices ?? []).map((i: any) => `${i.number} (${humanize(i.status ?? '')})`) }), title: (d) => d?.number ?? 'Order', subtitle: (d) => d?.vendorName, badge: (d) => badge(d?.status),
        sections: [
          { fields: [{ label: 'Request', value: (d) => d?.requisitionNumber }, { label: 'Subtotal', value: (d) => money(d?.subtotalMinor) }, { label: 'GST', value: (d) => money(d?.taxMinor) }, { label: 'Total', value: (d) => money(d?.totalMinor) }, { label: 'Expected', value: (d) => d?.expectedDate, format: 'date' }, { label: 'Deliver to', value: (d) => d?.deliveryLocation }, { label: 'Terms', value: (d) => d?.terms }, { label: 'Cancelled because', value: (d) => d?.cancelReason }] },
          { title: 'Lines', fields: [{ label: 'Items', value: (d) => (d?.lines ?? []).map((l: any) => `${l.lineNo}. ${l.description} · ${l.quantity} ${l.unit} @ ${formatMoney(l.unitPriceMinor)} · received ${l.receivedQty ?? 0}, accepted ${l.acceptedQty ?? 0}`), format: 'list' }] },
          { title: 'Receipts and bills', fields: [{ label: 'Goods receipts', value: (d) => d?.receiptNumbers, format: 'list' }, { label: 'Vendor bills', value: (d) => d?.invoiceNumbers, format: 'list' }] },
        ],
        actions: [
          { key: 'issue', label: 'Issue to vendor', method: 'POST', path: (d) => `/purchase-orders/${idOf(d)}/issue`, permission: 'procurement.orders.issue', when: (d) => d?.status === 'draft', form: { title: 'Issue order', fields: [{ kind: 'text', name: 'sentTo0', label: 'Email it to (optional)' }], toBody: (b) => (b.sentTo0 ? { sentTo: [String(b.sentTo0).trim()] } : {}) } },
          { key: 'close', label: 'Close order', method: 'POST', path: (d) => `/purchase-orders/${idOf(d)}/close`, permission: 'procurement.orders.issue', when: (d) => ['partially_received', 'received'].includes(d?.status), tone: 'secondary', confirm: 'Close this order? No more goods can be received on it.' },
          { key: 'cancel', label: 'Cancel order', method: 'POST', path: (d) => `/purchase-orders/${idOf(d)}/cancel`, permission: 'procurement.orders.cancel', when: (d) => ['draft', 'issued'].includes(d?.status), tone: 'danger', form: { title: 'Cancel order', submitLabel: 'Cancel order', fields: [reasonField] } },
        ] },
    },
    { kind: 'custom', id: 'receive', title: 'Receive goods', icon: 'cube-outline', blurb: 'Record a delivery against an order', permission: 'procurement.receipts.create', component: ReceiveGoodsScreen },
    {
      kind: 'resource', id: 'receipts', title: 'Goods receipts', icon: 'archive-outline', permission: 'procurement.receipts.read',
      list: { path: '/goods-receipts', select: (d) => d?.receipts ?? [], searchable: true, row: { title: (r) => r?.number ?? 'Receipt', subtitle: (r) => `Received ${formatDate(r?.receivedDate)}${r?.deliveryNoteNo ? ` · DN ${r.deliveryNoteNo}` : ''}`, badge: (r) => (r?.effects?.applied === false ? { text: 'Needs attention', tone: 'danger' as const } : undefined) } },
      detail: { path: (id) => `/goods-receipts/${id}`, select: (d) => d?.receipt ?? d, title: (d) => d?.number ?? 'Receipt', subtitle: (d) => `Received ${formatDate(d?.receivedDate)}`,
        sections: [{ fields: [{ label: 'Delivery note', value: (d) => d?.deliveryNoteNo }, { label: 'Notes', value: (d) => d?.notes }, { label: 'Stock and assets updated', value: (d) => d?.effects?.applied, format: 'bool' }, { label: 'Problems', value: (d) => d?.effects?.errors, format: 'list' }] }, { title: 'Lines', fields: [{ label: 'Items', value: (d) => (d?.lines ?? []).map((l: any) => `Line ${l.poLineNo}: received ${l.receivedQty}, accepted ${l.acceptedQty}, rejected ${l.rejectedQty}${l.rejectionReason ? ` (${l.rejectionReason})` : ''}`), format: 'list' }] }],
        actions: [{ key: 'retry', label: 'Retry stock and asset records', method: 'POST', path: (d) => `/goods-receipts/${idOf(d)}/retry-effects`, permission: 'procurement.receipts.create', when: (d) => d?.effects?.applied === false, tone: 'secondary' }] },
    },
    { kind: 'custom', id: 'enter-bill', title: 'Enter a vendor bill', icon: 'create-outline', blurb: 'Matched against order and goods received', permission: 'procurement.invoices.create', component: EnterBillScreen },
    {
      kind: 'resource', id: 'invoices', title: 'Vendor bills', icon: 'cash-outline', permission: 'procurement.invoices.read',
      list: { path: '/vendor-invoices', select: (d) => d?.invoices ?? [], searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['matched', 'on_hold', 'approved', 'paid', 'rejected']) }, { kind: 'select', name: 'overdue', label: 'Due', options: [{ value: 'true', label: 'Overdue only' }] }, { kind: 'lookup', name: 'vendorId', label: 'Vendor', source: procVendorSource }], row: { title: (r) => r?.number ?? 'Bill', subtitle: (r) => `${r?.vendorInvoiceNumber ?? ''} · due ${formatDate(r?.dueDate)}`, amount: (r) => r?.totalMinor, badge: (r) => badge(r?.status) } },
      detail: { path: (id) => `/vendor-invoices/${id}`, select: (d) => d?.invoice ?? d, title: (d) => d?.number ?? 'Bill', subtitle: (d) => d?.vendorInvoiceNumber, badge: (d) => badge(d?.status),
        sections: [
          { fields: [{ label: 'Invoice date', value: (d) => d?.invoiceDate, format: 'date' }, { label: 'Due', value: (d) => d?.dueDate, format: 'date' }, { label: 'Subtotal', value: (d) => money(d?.subtotalMinor) }, { label: 'GST', value: (d) => money(d?.taxMinor) }, { label: 'Total', value: (d) => money(d?.totalMinor) }, { label: 'Printed total', value: (d) => money(d?.declaredTotalMinor) }, { label: 'Rejected because', value: (d) => d?.rejectionReason }, { label: 'Approved on', value: (d) => d?.approvedAt, format: 'datetime' }, { label: 'Override reason', value: (d) => d?.override?.reason }, { label: 'Paid', value: (d) => (d?.paid ? `${formatDate(d.paid.at)} · ${humanize(d.paid.mode ?? '')} · ${d.paid.reference ?? ''}` : undefined) }] },
          { title: 'Matching', fields: [{ label: 'Result', value: (d) => humanize(d?.match?.result ?? '') }, { label: 'Issues', value: (d) => (d?.match?.issues ?? []).map((i: any) => i.message), format: 'list' }] },
          { title: 'Lines', fields: [{ label: 'Billed', value: (d) => (d?.lines ?? []).map((l: any) => `Line ${l.poLineNo}: ${l.quantity} @ ${formatMoney(l.unitPriceMinor)} (+${formatMoney(l.taxMinor)} GST)`), format: 'list' }] },
        ],
        actions: [
          { key: 'doc', label: 'Attach bill copy', method: 'POST', path: (d) => `/vendor-invoices/${idOf(d)}/documents`, permission: 'procurement.invoices.create', tone: 'secondary', form: { title: 'Attach a document', multipart: true, fields: [{ kind: 'file', name: 'file', label: 'Photo or PDF', required: true, accept: 'any' }, { kind: 'select', name: 'category', label: 'Type', options: opts(['attachment', 'invoice', 'agreement', 'tax_certificate', 'bank_proof', 'other']), default: 'attachment' }] } },
          { key: 'rematch', label: 'Re-match to receipts', method: 'POST', path: (d) => `/vendor-invoices/${idOf(d)}/rematch`, permission: 'procurement.invoices.create', when: (d) => ['matched', 'on_hold'].includes(d?.status), tone: 'secondary' },
          { key: 'approve', label: 'Approve for payment', method: 'POST', path: (d) => `/vendor-invoices/${idOf(d)}/approve`, permission: 'procurement.invoices.approve', when: (d) => d?.status === 'matched', confirm: 'Approve this bill for payment?' },
          { key: 'override', label: 'Approve despite mismatch', method: 'POST', path: (d) => `/vendor-invoices/${idOf(d)}/approve`, permission: 'procurement.invoices.override_match', when: (d) => d?.status === 'on_hold' && d?.match?.overridable === true, form: { title: 'Approve despite mismatch', fields: [{ kind: 'textarea', name: 'overrideReason', label: 'Why (required)', required: true, minLength: 5, maxLength: 500 }] } },
          { key: 'reject', label: 'Reject', method: 'POST', path: (d) => `/vendor-invoices/${idOf(d)}/reject`, permission: 'procurement.invoices.approve', when: (d) => ['matched', 'on_hold'].includes(d?.status), tone: 'danger', form: { title: 'Reject bill', submitLabel: 'Reject', fields: [reasonField] } },
          { key: 'pay', label: 'Record payment', method: 'POST', path: (d) => `/vendor-invoices/${idOf(d)}/pay`, permission: 'procurement.invoices.pay', when: (d) => d?.status === 'approved', idempotent: true, form: { title: 'Record payment', fields: [{ kind: 'select', name: 'mode', label: 'Paid by', required: true, options: opts(['bank', 'cash', 'upi', 'cheque']), default: 'bank' }, { kind: 'text', name: 'reference', label: 'Reference (UTR, cheque no.)', required: true, minLength: 3, maxLength: 60 }] } },
        ] },
    },
    {
      kind: 'report', id: 'summary', title: 'Purchasing summary', icon: 'stats-chart-outline', blurb: 'What is waiting on whom', permission: 'procurement.orders.read', path: '/procurement/summary',
      summary: (d) => [{ label: 'Requests awaiting approval', value: d?.requisitions?.submitted?.count ?? 0, format: 'number' }, { label: 'Approved, not yet ordered', value: d?.requisitions?.approved?.count ?? 0, format: 'number' }, { label: 'Orders open', value: (d?.orders?.issued?.count ?? 0) + (d?.orders?.partially_received?.count ?? 0), format: 'number' }, { label: 'Bills on hold', value: d?.invoices?.on_hold?.count ?? 0, format: 'number' }, { label: 'Bills to pay', value: d?.invoices?.approved?.count ?? 0, format: 'number' }, { label: 'Overdue bills', value: d?.overdueInvoices ?? 0, format: 'number' }],
      tables: [{ title: 'Amounts', rows: (d) => [['Requests awaiting approval', d?.requisitions?.submitted], ['Approved requests', d?.requisitions?.approved], ['Draft orders', d?.orders?.draft], ['Issued orders', d?.orders?.issued], ['Partly received orders', d?.orders?.partially_received], ['Bills matched', d?.invoices?.matched], ['Bills on hold', d?.invoices?.on_hold], ['Bills approved, unpaid', d?.invoices?.approved]].map(([label, v]: any) => ({ label, count: v?.count ?? 0, total: v?.totalMinor ?? 0 })), columns: [{ label: 'Stage', value: (r) => r.label }, { label: 'Count', value: (r) => r.count, format: 'number' }, { label: 'Amount', value: (r) => formatMoney(r.total) }] }],
    },
    {
      kind: 'report', id: 'assets', title: 'Asset depreciation', icon: 'trending-down-outline', blurb: 'Book value of assets bought through orders', permission: 'procurement.orders.read', path: '/procurement/asset-depreciation',
      params: [{ kind: 'date', name: 'asOf', label: 'As of (optional)' }], manual: false,
      summary: (d) => [{ label: 'Cost (this page)', value: formatMoney(d?.pageTotals?.costMinor ?? 0) }, { label: 'Depreciated', value: formatMoney(d?.pageTotals?.accumulatedMinor ?? 0) }, { label: 'Book value', value: formatMoney(d?.pageTotals?.bookValueMinor ?? 0) }],
      tables: [{ title: 'Assets', rows: (d) => d?.assets ?? [], columns: [{ label: 'Asset', value: (r) => r?.assetTag ?? r?.description ?? r?.name ?? '—' }, { label: 'Cost', value: (r) => formatMoney(r?.costMinor) }, { label: 'Book value', value: (r) => formatMoney(r?.bookValueMinor) }, { label: 'Months', value: (r) => r?.monthsElapsed, format: 'number' }] }],
    },
    {
      kind: 'resource', id: 'settings', title: 'Approval limits and matching', icon: 'settings-outline', blurb: 'Who approves what, price tolerances', permission: 'procurement.settings.read',
      list: { path: '/procurement/settings', unpaged: true, select: (d) => (d?.settings ? [d.settings] : []), row: { title: () => 'Purchasing settings', subtitle: (r) => `Order may exceed approval by ${((r?.poToleranceBp ?? 0) / 100).toFixed(1)}%` } },
      detail: { path: () => '/procurement/settings', fromList: true, select: (d) => d, title: () => 'Purchasing settings',
        sections: [{ title: 'Approval levels', fields: [{ label: 'Tiers', value: (d) => (d?.approvalTiers ?? []).map((t: any) => `${t.upToMinor == null ? 'Anything above' : `Up to ${formatMoney(t.upToMinor)}`} → level ${t.level}`), format: 'list' }] }, { title: 'Matching tolerances', fields: [{ label: 'Order above approved amount', value: (d) => (d?.poToleranceBp != null ? `${d.poToleranceBp / 100}%` : undefined) }, { label: 'Bill price above order price', value: (d) => (d?.priceToleranceBp != null ? `${d.priceToleranceBp / 100}%` : undefined) }, { label: 'Bill total difference allowed', value: (d) => money(d?.totalToleranceMinor) }] }],
        edit: { permission: 'procurement.settings.manage', method: 'PUT', path: () => '/procurement/settings', form: { title: 'Tolerances', toBody: (b) => b, initial: (d) => ({ poToleranceBp: d?.poToleranceBp != null ? String(d.poToleranceBp / 100) : '', priceToleranceBp: d?.priceToleranceBp != null ? String(d.priceToleranceBp / 100) : '' }), fields: [{ kind: 'number', name: 'poToleranceBp', label: 'Order may exceed approved amount by (%)', min: 0, max: 50 }, { kind: 'number', name: 'priceToleranceBp', label: 'Bill price may exceed order price by (%)', min: 0, max: 20 }] } } },
    },
  ],
};
export { GST_OPTIONS };
