import type { ActionDef, FieldDef, LookupSource, ModuleDef } from '../../engine/types';
import { opts } from '../../engine/types';
import { formatDate, humanize, statusTone } from '../../lib/format';
import { staffSource } from '../../lib/sources';
import { locationSource } from '../people/staff';

const badge = (s: any) => (s ? { text: humanize(String(s)), tone: statusTone(s) } : undefined);
const idOf = (d: any) => d?._id ?? d?.id;
const WO_CATEGORIES = ['electrical', 'plumbing', 'carpentry', 'hvac', 'it', 'civil', 'safety', 'general'];
const assetSource: LookupSource = { path: '/assets', label: (r) => `${r?.name ?? 'Asset'}${r?.assetCode ? ` (${r.assetCode})` : ''}` };
const itemSource: LookupSource = { path: '/inventory-items', query: { status: 'active' }, label: (r) => `${r?.name ?? 'Item'}${r?.unit ? ` (${r.unit})` : ''}` };
const CODE = { pattern: '^[A-Za-z0-9_./-]{2,30}$', patternMessage: 'Letters, digits and - _ . / (2 to 30)', maxLength: 30 };

/** Completion: drop an empty materials list so the server is not sent `[]` entries it would reject. */
export const completeToBody = (b: any) => {
  const out = { ...b };
  if (Array.isArray(out.materialsUsed)) {
    out.materialsUsed = out.materialsUsed.filter((m: any) => m?.itemId && Number(m?.quantity) > 0);
    if (!out.materialsUsed.length) delete out.materialsUsed;
  }
  return out;
};
/** Stock movements that need a written reason. */
export const needsReason = (type: string) => ['adjust_up', 'adjust_down', 'write_off'].includes(type);

// ---------------------------------------------------------------- assets
const assetFields = (create: boolean): FieldDef[] => [
  ...(create ? [{ kind: 'text', name: 'assetCode', label: 'Asset code', required: true, ...CODE } as FieldDef] : []),
  { kind: 'text', name: 'name', label: 'Name', required: create, minLength: 2, maxLength: 100 },
  { kind: 'text', name: 'category', label: 'Category', required: create, minLength: 2, maxLength: 50 },
  { kind: 'lookup', name: 'locationId', label: 'Location', source: locationSource },
  ...(create ? [{ kind: 'date', name: 'purchaseDate', label: 'Purchased on' } as FieldDef, { kind: 'money', name: 'purchaseCostMinor', label: 'Cost (₹)' } as FieldDef] : []),
  { kind: 'date', name: 'warrantyExpiry', label: 'Warranty ends' },
  { kind: 'lookup', name: 'assignedToStaffId', label: 'Assigned to', source: staffSource },
];
export const assets: ModuleDef = {
  key: 'assets', title: 'Assets', icon: 'cube-outline', blurb: 'Equipment register and warranties.',
  screens: [{
    kind: 'resource', id: 'assets', title: 'Assets', icon: 'cube-outline', permission: 'assets.read',
    list: { path: '/assets', searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'inRepair', 'retired', 'disposed']) }, { kind: 'text', name: 'category', label: 'Category' }, { kind: 'lookup', name: 'locationId', label: 'Location', source: locationSource }, { kind: 'select', name: 'warrantyDays', label: 'Warranty', options: [{ value: '30', label: 'Ends within 30 days' }, { value: '60', label: 'Ends within 60 days' }, { value: '90', label: 'Ends within 90 days' }] }], row: { title: (r) => r?.name ?? 'Asset', subtitle: (r) => `${r?.assetCode ?? ''} · ${r?.category ?? ''}`, meta: (r) => (r?.warrantyExpiry ? `Warranty to ${formatDate(r.warrantyExpiry)}` : undefined), badge: (r) => badge(r?.status) } },
    create: { path: '/assets', permission: 'assets.create', form: { title: 'New asset', fields: assetFields(true) } },
    detail: {
      path: (id) => `/assets/${id}`, select: (d) => ({ ...(d?.asset ?? d), openWorkOrders: d?.openWorkOrders ?? [] }), title: (d) => d?.name ?? 'Asset', subtitle: (d) => d?.assetCode, badge: (d) => badge(d?.status),
      sections: [
        { fields: [{ label: 'Category', value: (d) => d?.category }, { label: 'Purchased', value: (d) => d?.purchaseDate, format: 'date' }, { label: 'Cost', value: (d) => d?.purchaseCostMinor, format: 'money' }, { label: 'Warranty ends', value: (d) => d?.warrantyExpiry, format: 'date' }, { label: 'Ended because', value: (d) => d?.endReason }] },
        { title: 'Open repair requests', fields: [{ label: 'Requests', format: 'list', value: (d) => (d?.openWorkOrders ?? []).map((w: any) => `${w?.orderNumber ?? ''} ${w?.title ?? ''} · ${humanize(w?.status ?? '')}`) }] },
      ],
      edit: { permission: 'assets.update', path: (d) => `/assets/${idOf(d)}`, form: { title: 'Edit asset', fields: assetFields(false), initial: (d) => ({ ...d, warrantyExpiry: String(d?.warrantyExpiry ?? '').slice(0, 10) }) } },
      actions: [
        { key: 'retire', label: 'Retire', method: 'POST', path: (d) => `/assets/${idOf(d)}/retire`, permission: 'assets.update', tone: 'secondary', when: (d) => ['active', 'inRepair'].includes(d?.status), form: { title: 'Retire asset', fields: [{ kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 5, maxLength: 300 }] } },
        { key: 'dispose', label: 'Dispose', method: 'POST', path: (d) => `/assets/${idOf(d)}/dispose`, permission: 'assets.dispose', tone: 'danger', when: (d) => d?.status === 'retired', form: { title: 'Dispose of asset', submitLabel: 'Dispose', fields: [{ kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 5, maxLength: 300 }] } },
      ] as ActionDef[],
    },
  }],
};

// ---------------------------------------------------------------- maintenance
const woRow = { title: (r: any) => r?.title ?? 'Request', subtitle: (r: any) => `${r?.orderNumber ?? ''} · ${humanize(r?.category ?? '')}`, meta: (r: any) => (r?.targetDate ? `Target ${formatDate(r.targetDate)}` : undefined), badge: (r: any) => badge(r?.status) };
export const maintenance: ModuleDef = {
  key: 'maintenance', title: 'Repairs', icon: 'construct-outline', blurb: 'Repair requests and facilities summary.', featured: true,
  screens: [
    {
      kind: 'resource', id: 'work-orders', title: 'Repair requests', icon: 'construct-outline', permission: 'maintenance.work_orders.read',
      list: { path: '/maintenance-work-orders', searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['reported', 'triaged', 'assigned', 'inProgress', 'awaitingParts', 'completed', 'verified', 'cancelled']) }, { kind: 'select', name: 'priority', label: 'Priority', options: opts(['low', 'normal', 'high', 'critical']) }, { kind: 'select', name: 'category', label: 'Category', options: opts(WO_CATEGORIES) }, { kind: 'select', name: 'overdue', label: 'Overdue', options: [{ value: 'true', label: 'Overdue only' }] }], row: woRow },
      create: { path: '/maintenance-work-orders', permission: 'maintenance.work_orders.create', label: 'Report', form: { title: 'Report a repair', fields: [{ kind: 'text', name: 'title', label: 'What needs fixing?', required: true, minLength: 3, maxLength: 150 }, { kind: 'lookup', name: 'assetId', label: 'Equipment (optional)', source: assetSource }, { kind: 'lookup', name: 'locationId', label: 'Where', source: locationSource }, { kind: 'select', name: 'category', label: 'Type', options: opts(WO_CATEGORIES) }, { kind: 'select', name: 'priority', label: 'Urgency', options: opts(['low', 'normal', 'high']) }, { kind: 'textarea', name: 'description', label: 'Details', maxLength: 2000 }] } },
      detail: {
        path: (id) => `/maintenance-work-orders/${id}`, select: (d) => d?.workOrder ?? d, title: (d) => d?.title ?? 'Request', subtitle: (d) => d?.orderNumber, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Details', value: (d) => d?.description }, { label: 'Type', value: (d) => humanize(d?.category ?? '') }, { label: 'Priority', value: (d) => humanize(d?.priority ?? '') }, { label: 'Safety critical', value: (d) => d?.safetyCritical, format: 'bool' }, { label: 'Target date', value: (d) => d?.targetDate, format: 'date' }, { label: 'Completion notes', value: (d) => d?.completionNotes }, { label: 'Cost', value: (d) => d?.costMinor, format: 'money' }] }],
        actions: [
          { key: 'triage', label: 'Triage', method: 'POST', path: (d) => `/maintenance-work-orders/${idOf(d)}/triage`, permission: 'maintenance.work_orders.triage', when: (d) => d?.status === 'reported', form: { title: 'Triage', fields: [{ kind: 'select', name: 'priority', label: 'Priority', required: true, default: 'normal', options: opts(['low', 'normal', 'high', 'critical']) }, { kind: 'switch', name: 'safetyCritical', label: 'Safety critical' }, { kind: 'select', name: 'category', label: 'Type', options: opts(WO_CATEGORIES) }, { kind: 'date', name: 'targetDate', label: 'Target date' }] } },
          { key: 'assign', label: 'Assign technician', method: 'POST', path: (d) => `/maintenance-work-orders/${idOf(d)}/assign`, permission: 'maintenance.work_orders.assign', when: (d) => ['triaged', 'assigned'].includes(d?.status), form: { title: 'Assign', fields: [{ kind: 'lookup', name: 'technicianStaffId', label: 'Technician', required: true, source: staffSource }, { kind: 'date', name: 'targetDate', label: 'Target date' }] } },
          { key: 'start', label: 'Start work', method: 'POST', path: (d) => `/maintenance-work-orders/${idOf(d)}/start`, permission: 'maintenance.work_orders.complete', when: (d) => ['assigned', 'awaitingParts'].includes(d?.status) },
          { key: 'parts', label: 'Waiting for parts', method: 'POST', path: (d) => `/maintenance-work-orders/${idOf(d)}/awaiting-parts`, permission: 'maintenance.work_orders.complete', tone: 'secondary', when: (d) => d?.status === 'inProgress', form: { title: 'Waiting for parts', fields: [{ kind: 'textarea', name: 'note', label: 'What is needed', required: true, minLength: 3, maxLength: 500 }] } },
          { key: 'complete', label: 'Mark complete', method: 'POST', path: (d) => `/maintenance-work-orders/${idOf(d)}/complete`, permission: 'maintenance.work_orders.complete', when: (d) => d?.status === 'inProgress', form: { title: 'Complete', toBody: completeToBody, fields: [{ kind: 'textarea', name: 'completionNotes', label: 'What was done', required: true, minLength: 5, maxLength: 1000 }, { kind: 'money', name: 'costMinor', label: 'Cost (₹)' }, { kind: 'lines', name: 'materialsUsed', label: 'Stock used (up to 20)', itemLabel: 'Item', item: [{ kind: 'lookup', name: 'itemId', label: 'Item', required: true, source: itemSource }, { kind: 'integer', name: 'quantity', label: 'Quantity', required: true, min: 1, max: 100000 }] }] } },
          { key: 'pass', label: 'Verify: passed', method: 'POST', path: (d) => `/maintenance-work-orders/${idOf(d)}/verify`, permission: 'maintenance.work_orders.verify', when: (d) => d?.status === 'completed', form: { title: 'Verify', fields: [{ kind: 'textarea', name: 'notes', label: 'Notes (optional)', maxLength: 500 }], toBody: (b) => ({ result: 'pass', ...b }) } },
          { key: 'fail', label: 'Verify: send back', method: 'POST', path: (d) => `/maintenance-work-orders/${idOf(d)}/verify`, permission: 'maintenance.work_orders.verify', tone: 'danger', when: (d) => d?.status === 'completed', form: { title: 'Send back', submitLabel: 'Send back', fields: [{ kind: 'textarea', name: 'notes', label: 'What is still wrong', required: true, minLength: 3, maxLength: 500 }], toBody: (b) => ({ result: 'fail', ...b }) } },
          { key: 'cancel', label: 'Cancel request', method: 'POST', path: (d) => `/maintenance-work-orders/${idOf(d)}/cancel`, permission: 'maintenance.work_orders.cancel', tone: 'danger', when: (d) => !['completed', 'verified', 'cancelled'].includes(d?.status), form: { title: 'Cancel', submitLabel: 'Cancel request', fields: [{ kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 3, maxLength: 500 }] } },
        ] as ActionDef[],
      },
    },
    {
      kind: 'report', id: 'summary', title: 'Facilities summary', icon: 'stats-chart-outline', permission: 'maintenance.work_orders.read', path: '/facilities-reports/summary',
      params: [{ kind: 'date', name: 'from', label: 'From', required: true }, { kind: 'date', name: 'to', label: 'To', required: true }],
      summary: (d) => [{ label: 'Overdue repairs', value: d?.workOrders?.overdue ?? 0, format: 'number' }, { label: 'Low-stock items', value: d?.inventory?.lowStockItems ?? 0, format: 'number' }, { label: 'Warranties ending (60 days)', value: d?.assets?.warrantyExpiringIn60Days ?? 0, format: 'number' }],
      tables: [
        { title: 'Repairs by status', rows: (d) => Object.entries(d?.workOrders?.byStatus ?? {}).map(([status, n]) => ({ status, n })), columns: [{ label: 'Status', value: (r) => humanize(String(r?.status ?? '')) }, { label: 'Count', value: (r) => r?.n, format: 'number' }] },
        { title: 'Repair cost by type', rows: (d) => Object.entries(d?.workOrders?.costMinorByCategory ?? {}).map(([category, minor]) => ({ category, minor })), columns: [{ label: 'Type', value: (r) => humanize(String(r?.category ?? '')) }, { label: 'Cost', value: (r) => r?.minor, format: 'money' }] },
        { title: 'Canteen checks', rows: (d) => Object.entries(d?.canteenChecks ?? {}).map(([status, n]) => ({ status, n })), columns: [{ label: 'Result', value: (r) => humanize(String(r?.status ?? '')) }, { label: 'Count', value: (r) => r?.n, format: 'number' }] },
      ],
    },
  ],
};

// ---------------------------------------------------------------- inventory
const TXN = ['receive', 'issue', 'return', 'adjust_up', 'adjust_down', 'write_off'];
export const inventory: ModuleDef = {
  key: 'inventory', title: 'Inventory', icon: 'file-tray-stacked-outline', blurb: 'Stock items and movements.',
  screens: [
    {
      kind: 'resource', id: 'items', title: 'Stock items', icon: 'file-tray-stacked-outline', permission: 'inventory.items.read',
      list: { path: '/inventory-items', searchable: true, filters: [{ kind: 'select', name: 'lowStock', label: 'Stock level', options: [{ value: 'true', label: 'Low stock only' }] }, { kind: 'text', name: 'category', label: 'Category' }, { kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'archived']) }], row: { title: (r) => r?.name ?? 'Item', subtitle: (r) => r?.itemCode, meta: (r) => `${r?.stock ?? 0} ${r?.unit ?? ''} in stock`, badge: (r) => (r?.lowStock ? { text: 'Low stock', tone: 'warning' } : undefined) } },
      create: { path: '/inventory-items', permission: 'inventory.items.create', form: { title: 'New stock item', fields: [{ kind: 'text', name: 'itemCode', label: 'Item code', required: true, ...CODE }, { kind: 'text', name: 'name', label: 'Name', required: true, minLength: 2, maxLength: 100 }, { kind: 'text', name: 'unit', label: 'Unit (e.g. pcs, kg)', required: true, maxLength: 20 }, { kind: 'text', name: 'category', label: 'Category', maxLength: 50 }, { kind: 'integer', name: 'reorderLevel', label: 'Reorder level', min: 0, max: 1000000 }] } },
      detail: { path: (id) => `/inventory-items/${id}`, fromList: true, select: (d) => d?.item ?? d, title: (d) => d?.name ?? 'Item', subtitle: (d) => d?.itemCode,
        sections: [{ fields: [{ label: 'In stock', value: (d) => `${d?.stock ?? 0} ${d?.unit ?? ''}` }, { label: 'Reorder level', value: (d) => d?.reorderLevel }, { label: 'Category', value: (d) => d?.category }] }],
        edit: { permission: 'inventory.items.update', path: (d) => `/inventory-items/${idOf(d)}`, form: { title: 'Edit item', fields: [{ kind: 'text', name: 'name', label: 'Name', required: true, minLength: 2, maxLength: 100 }, { kind: 'text', name: 'category', label: 'Category', maxLength: 50 }, { kind: 'integer', name: 'reorderLevel', label: 'Reorder level', min: 0, max: 1000000 }], initial: (d) => d } },
        actions: [{ key: 'archive', label: 'Archive item', method: 'DELETE', path: (d) => `/inventory-items/${idOf(d)}`, permission: 'inventory.items.update', tone: 'danger', confirm: 'Archive this item?', after: 'back' }] },
    },
    {
      kind: 'resource', id: 'transactions', title: 'Stock movements', icon: 'swap-vertical-outline', permission: 'inventory.transactions.read',
      list: { path: '/inventory-transactions', filters: [{ kind: 'lookup', name: 'itemId', label: 'Item', source: itemSource }, { kind: 'select', name: 'transactionType', label: 'Type', options: opts(TXN) }, { kind: 'date', name: 'from', label: 'From' }, { kind: 'date', name: 'to', label: 'To' }], row: { title: (r) => `${humanize(r?.transactionType ?? 'Movement')} · ${r?.quantity ?? ''}`, subtitle: (r) => r?.reason, meta: (r) => formatDate(r?.createdAt) } },
      create: { path: '/inventory-transactions', permission: 'inventory.transactions.create', label: 'Record', form: { title: 'Record stock movement', fields: [{ kind: 'lookup', name: 'itemId', label: 'Item', required: true, source: itemSource }, { kind: 'select', name: 'transactionType', label: 'Type', required: true, options: opts(TXN) }, { kind: 'integer', name: 'quantity', label: 'Quantity', required: true, min: 1, max: 1000000 }, { kind: 'money', name: 'unitCostMinor', label: 'Cost per unit (₹)', showWhen: (v) => v.transactionType === 'receive' }, { kind: 'lookup', name: 'locationId', label: 'Location', source: locationSource }, { kind: 'textarea', name: 'reason', label: 'Reason (required for adjustments and write-offs)', required: false, minLength: 5, maxLength: 300 }] } },
    },
  ],
};

// ---------------------------------------------------------------- canteen
export const canteen: ModuleDef = {
  key: 'canteen', title: 'Canteen', icon: 'restaurant-outline', blurb: 'Hygiene and food-safety checks.',
  screens: [{
    kind: 'resource', id: 'checks', title: 'Canteen checks', icon: 'restaurant-outline', permission: 'canteen.checks.read',
    list: { path: '/canteen-checks', filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['submitted', 'passed', 'failed', 'correctiveActionRequired', 'closed']) }, { kind: 'select', name: 'checkType', label: 'Type', options: opts(['hygiene', 'temperature', 'stock', 'food_safety', 'cleanliness']) }, { kind: 'date', name: 'from', label: 'From' }, { kind: 'date', name: 'to', label: 'To' }], row: { title: (r) => `${humanize(r?.checkType ?? 'Check')} check`, subtitle: (r) => formatDate(r?.occurredAt), meta: (r) => (r?.hasFailures ? 'Has failed items' : undefined), badge: (r) => badge(r?.status) } },
    create: { path: '/canteen-checks', permission: 'canteen.checks.create', label: 'New check', form: { title: 'New check', fields: [{ kind: 'select', name: 'checkType', label: 'Type', required: true, options: opts(['hygiene', 'temperature', 'stock', 'food_safety', 'cleanliness']) }, { kind: 'lookup', name: 'locationId', label: 'Where', source: locationSource }, { kind: 'lines', name: 'checklist', label: 'Checklist', itemLabel: 'Item', minItems: 1, required: true, item: [{ kind: 'text', name: 'item', label: 'What was checked', required: true, minLength: 2, maxLength: 120 }, { kind: 'switch', name: 'ok', label: 'Looks fine', default: true }, { kind: 'text', name: 'note', label: 'Note', maxLength: 200 }] }, { kind: 'textarea', name: 'issues', label: 'Issues found', maxLength: 1000 }] } },
    detail: { path: (id) => `/canteen-checks/${id}`, fromList: true, select: (d) => d?.check ?? d, title: (d) => `${humanize(d?.checkType ?? 'Check')} check`, subtitle: (d) => formatDate(d?.occurredAt), badge: (d) => badge(d?.status),
      sections: [{ fields: [{ label: 'Issues', value: (d) => d?.issues }, { label: 'Review note', value: (d) => d?.reviewNote }] }, { title: 'Checklist', fields: [{ label: 'Items', format: 'list', value: (d) => (d?.checklist ?? []).map((c: any) => `${c?.ok ? '✓' : '✗'} ${c?.item}${c?.note ? ` — ${c.note}` : ''}`) }] }],
      actions: [
        { key: 'review', label: 'Review', method: 'POST', path: (d) => `/canteen-checks/${idOf(d)}/review`, permission: 'canteen.checks.review', when: (d) => d?.status === 'submitted', form: { title: 'Review check', fields: [{ kind: 'select', name: 'outcome', label: 'Outcome', required: true, options: opts(['passed', 'failed', 'correctiveActionRequired']) }, { kind: 'textarea', name: 'note', label: 'Note (required unless passed)', maxLength: 500 }] } },
        { key: 'close', label: 'Close', method: 'POST', path: (d) => `/canteen-checks/${idOf(d)}/close`, permission: 'canteen.checks.review', tone: 'secondary', when: (d) => ['failed', 'correctiveActionRequired'].includes(d?.status), form: { title: 'Close check', fields: [{ kind: 'textarea', name: 'note', label: 'What was done', required: true, minLength: 3, maxLength: 500 }] } },
      ] as ActionDef[] },
  }],
};

