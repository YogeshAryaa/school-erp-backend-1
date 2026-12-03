import type { ActionDef, FieldDef, ModuleDef } from '../../engine/types';
import { opts } from '../../engine/types';
import { formatDate, guessTitle, humanize, statusTone } from '../../lib/format';
import { academicSessionSource, classSource, staffSource, studentSource } from '../../lib/sources';
import { CollectFeeScreen } from './collect';
import { MyPayslipsScreen } from './payslips';
import { planCheck, planFields, planToBody, planToForm, structureCheck, structureFields, structureLiveNote, structureToBody, structureToForm } from './feeSetupLogic';

const badge = (s: any) => (s ? { text: humanize(String(s)), tone: statusTone(s) } : undefined);
const idOf = (d: any) => d?._id ?? d?.id;
const note = (label = 'Note (optional)'): FieldDef => ({ kind: 'textarea', name: 'note', label, maxLength: 300 });
const OFFLINE = ['cash', 'bank_transfer', 'cheque', 'upi_offline', 'card_offline', 'other'];

// ------------------------------------------------------------------ fees
const fees: ModuleDef = {
  key: 'fees', title: 'Fees & payments', icon: 'cash-outline', blurb: 'Collect fees, invoices, concessions, refunds and reports.', featured: true,
  screens: [
    { kind: 'custom', id: 'collect', title: 'Collect fee', icon: 'wallet-outline', blurb: 'Record cash, cheque, bank or UPI received', permission: 'payments.record_manual', component: CollectFeeScreen },
    {
      kind: 'resource', id: 'invoices', title: 'Invoices', icon: 'receipt-outline', permission: 'fees.invoices.read',
      list: { path: '/fee-invoices', searchable: false, filters: [{ kind: 'lookup', name: 'studentId', label: 'Student', source: studentSource }, { kind: 'select', name: 'state', label: 'State', options: opts(['issued', 'partially_paid', 'paid', 'overdue', 'void']) }], row: { title: (r) => r?.label ?? r?.invoiceNumber ?? guessTitle(r), subtitle: (r) => `${r?.invoiceNumber ?? ''} · due ${formatDate(r?.dueDate)}`, meta: (r) => (typeof r?.balancePaise === 'number' ? `Balance ${(r.balancePaise / 100).toLocaleString('en-IN')}` : undefined), badge: (r) => badge(r?.state) } },
      detail: {
        path: (id) => `/fee-invoices/${id}`, select: (d) => ({ ...(d?.invoice ?? {}), allocations: d?.allocations ?? [], adjustments: d?.adjustments ?? [] }), title: (d) => d?.label ?? d?.invoiceNumber ?? 'Invoice', subtitle: (d) => d?.invoiceNumber, badge: (d) => badge(d?.state),
        sections: [
          { fields: [{ label: 'Due date', value: (d) => d?.dueDate, format: 'date' }, { label: 'Total', value: (d) => d?.totalPaise, format: 'money' }, { label: 'Paid', value: (d) => d?.paidPaise, format: 'money' }, { label: 'Balance', value: (d) => d?.balancePaise, format: 'money' }] },
          { title: 'Payments applied', fields: [{ label: 'Allocations', format: 'list', value: (d) => (d?.allocations ?? []).map((a: any) => `${formatDate(a?.createdAt)} · ${a?.kind === 'reversal' ? '−' : ''}${((a?.amountPaise ?? 0) / 100).toLocaleString('en-IN')}`) }] },
          { title: 'Adjustments', fields: [{ label: 'History', format: 'list', value: (d) => (d?.adjustments ?? []).map((a: any) => `${((a?.amountPaise ?? 0) / 100).toLocaleString('en-IN')} · ${a?.reason ?? ''}`) }] },
        ],
        actions: [
          { key: 'adjust', label: 'Adjust amount', method: 'POST', path: (d) => `/fee-invoices/${idOf(d)}/adjustments`, permission: 'fees.invoices.adjust', tone: 'secondary', when: (d) => !['void', 'paid'].includes(d?.state), form: { title: 'Adjust invoice', fields: [{ kind: 'money', name: 'amountPaise', label: 'Amount (₹, negative reduces the bill)', required: true, allowNegative: true }, { kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 5, maxLength: 300 }] } },
          { key: 'void', label: 'Void invoice', method: 'POST', path: (d) => `/fee-invoices/${idOf(d)}/void`, permission: 'fees.invoices.void', tone: 'danger', when: (d) => d?.state !== 'void' && !(d?.paidPaise > 0), form: { title: 'Void invoice', submitLabel: 'Void invoice', fields: [{ kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 5, maxLength: 300 }] } },
        ],
      },
    },
    {
      kind: 'resource', id: 'payments', title: 'Payments', icon: 'card-outline', permission: 'payments.read',
      list: { path: '/payments', searchable: false, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['created', 'pending', 'captured', 'failed', 'under_review']) }, { kind: 'select', name: 'method', label: 'Method', options: opts([...OFFLINE, 'online']) }, { kind: 'lookup', name: 'studentId', label: 'Student', source: studentSource }], row: { title: (r) => `${((r?.amountPaise ?? 0) / 100).toLocaleString('en-IN')} · ${humanize(r?.method ?? '')}`, subtitle: (r) => r?.receiptNumber ?? r?.reference, meta: (r) => formatDate(r?.capturedAt ?? r?.createdAt), badge: (r) => badge(r?.displayStatus ?? r?.status) } },
      detail: {
        path: (id) => `/payments/${id}`, select: (d) => ({ ...(d?.payment ?? {}), allocations: d?.allocations ?? [], refunds: d?.refunds ?? [] }), title: (d) => d?.receiptNumber ?? 'Payment', subtitle: (d) => humanize(d?.method ?? ''), badge: (d) => badge(d?.displayStatus ?? d?.status),
        sections: [{ fields: [{ label: 'Amount', value: (d) => d?.amountPaise, format: 'money' }, { label: 'Received', value: (d) => d?.receivedOn ?? d?.capturedAt, format: 'date' }, { label: 'Reference', value: (d) => d?.reference }, { label: 'Refunded', value: (d) => d?.refundedPaise, format: 'money' }, { label: 'Note', value: (d) => d?.note }] }],
        actions: [
          { key: 'refund', label: 'Request a refund', method: 'POST', path: (d) => `/payments/${idOf(d)}/refund-requests`, permission: 'refunds.request', tone: 'secondary', when: (d) => d?.status === 'captured', form: { title: 'Refund request', fields: [{ kind: 'money', name: 'amountPaise', label: 'Amount to refund (₹)', required: true }, { kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 5, maxLength: 300 }] } },
        ],
      },
    },
    {
      kind: 'resource', id: 'refunds', title: 'Refund requests', icon: 'return-down-back-outline', anyPermission: ['refunds.request', 'refunds.approve', 'refunds.process'],
      list: { path: '/refund-requests', searchable: false, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['requested', 'approved', 'rejected', 'processing', 'processed', 'failed']) }], row: { title: (r) => `${((r?.amountPaise ?? 0) / 100).toLocaleString('en-IN')} refund`, subtitle: (r) => r?.reason, meta: (r) => formatDate(r?.createdAt), badge: (r) => badge(r?.status) } },
      detail: {
        path: (id) => `/refund-requests/${id}`, fromList: true, select: (d) => d?.refund ?? d, title: (d) => `Refund ${((d?.amountPaise ?? 0) / 100).toLocaleString('en-IN')}`, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Amount', value: (d) => d?.amountPaise, format: 'money' }, { label: 'Reason', value: (d) => d?.reason }, { label: 'Decision note', value: (d) => d?.decisionNote }, { label: 'Reference', value: (d) => d?.reference }] }],
        actions: [
          { key: 'approve', label: 'Approve', method: 'POST', path: (d) => `/refund-requests/${idOf(d)}/approve`, permission: 'refunds.approve', when: (d) => d?.status === 'requested', form: { title: 'Approve refund', fields: [note()] } },
          { key: 'reject', label: 'Reject', method: 'POST', path: (d) => `/refund-requests/${idOf(d)}/reject`, permission: 'refunds.approve', tone: 'danger', when: (d) => d?.status === 'requested', form: { title: 'Reject refund', fields: [note('Reason (at least 3 characters)')] } },
          { key: 'process', label: 'Mark as refunded', method: 'POST', path: (d) => `/refund-requests/${idOf(d)}/process`, permission: 'refunds.process', idempotent: true, when: (d) => d?.status === 'approved', confirm: 'Process this refund now? Money moves back to the payer.', form: { title: 'Process refund', fields: [{ kind: 'text', name: 'reference', label: 'Bank / UPI reference (optional)', maxLength: 60 }] } },
        ],
      },
    },
    {
      kind: 'resource', id: 'concessions', title: 'Concessions', icon: 'pricetag-outline', permission: 'fees.concessions.read',
      list: { path: '/fee-concessions', searchable: false, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['pending', 'approved', 'rejected', 'revoked']) }], row: { title: (r) => r?.name ?? guessTitle(r), subtitle: (r) => (r?.type === 'percent' ? `${(r?.percentBp ?? 0) / 100}% off` : `${((r?.flatPaise ?? 0) / 100).toLocaleString('en-IN')} off`), badge: (r) => badge(r?.status) } },
      create: { path: '/fee-concessions', permission: 'fees.concessions.request', form: { title: 'Request a concession', toBody: (v) => { const b: any = { ...v }; if (b.type === 'percent') { b.percentBp = Math.round(Number(b.percent) * 100); delete b.flatPaise; } else { delete b.percentBp; } delete b.percent; return b; }, fields: [
        { kind: 'lookup', name: 'studentId', label: 'Student', required: true, source: studentSource }, { kind: 'lookup', name: 'academicSessionId', label: 'Academic session', required: true, source: academicSessionSource },
        { kind: 'text', name: 'name', label: 'Name (e.g. Sibling discount)', required: true, minLength: 2, maxLength: 80 }, { kind: 'select', name: 'type', label: 'Type', required: true, options: opts(['percent', 'flat']), default: 'percent' },
        { kind: 'number', name: 'percent', label: 'Percent off', min: 0.01, max: 100, showWhen: (v) => v.type !== 'flat' }, { kind: 'money', name: 'flatPaise', label: 'Flat amount off (₹)', showWhen: (v) => v.type === 'flat' },
        { kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 5, maxLength: 300 }] } },
      detail: {
        path: (id) => `/fee-concessions/${id}`, fromList: true, select: (d) => d?.concession ?? d, title: (d) => d?.name ?? 'Concession', badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Type', value: (d) => humanize(d?.type ?? '') }, { label: 'Percent', value: (d) => (d?.percentBp ? `${d.percentBp / 100}%` : undefined) }, { label: 'Flat', value: (d) => d?.flatPaise, format: 'money' }, { label: 'Reason', value: (d) => d?.reason }, { label: 'Decision note', value: (d) => d?.decisionNote }] }],
        actions: [
          { key: 'approve', label: 'Approve', method: 'POST', path: (d) => `/fee-concessions/${idOf(d)}/approve`, permission: 'fees.concessions.approve', when: (d) => d?.status === 'pending', form: { title: 'Approve', fields: [note()] } },
          { key: 'reject', label: 'Reject', method: 'POST', path: (d) => `/fee-concessions/${idOf(d)}/reject`, permission: 'fees.concessions.approve', tone: 'danger', when: (d) => d?.status === 'pending', form: { title: 'Reject', fields: [note('Reason (at least 3 characters)')] } },
          { key: 'revoke', label: 'Revoke', method: 'POST', path: (d) => `/fee-concessions/${idOf(d)}/revoke`, permission: 'fees.concessions.approve', tone: 'danger', when: (d) => d?.status === 'approved', form: { title: 'Revoke', fields: [note('Reason (at least 3 characters)')] } },
        ],
      },
    },
    {
      kind: 'resource', id: 'structures', title: 'Fee structures', icon: 'list-outline', permission: 'fees.structures.read',
      list: { path: '/fee-structures', searchable: false, filters: [{ kind: 'lookup', name: 'classId', label: 'Class', source: classSource }, { kind: 'select', name: 'status', label: 'Status', options: opts(['draft', 'active', 'archived']) }], row: { title: (r) => r?.name ?? guessTitle(r), subtitle: (r) => `${(r?.installments ?? []).length} installment(s)`, badge: (r) => badge(r?.status) } },
      create: { path: '/fee-structures', permission: 'fees.structures.manage', label: 'New structure', form: { title: 'New fee structure', fields: structureFields(true), toBody: structureToBody, check: structureCheck, liveNote: structureLiveNote } },
      detail: {
        path: (id) => `/fee-structures/${id}`, select: (d) => d?.structure ?? d?.feeStructure ?? d, title: (d) => d?.name ?? 'Fee structure', badge: (d) => badge(d?.status),
        sections: [{ title: 'Items', fields: [{ label: 'Fee heads', format: 'list', value: (d) => (d?.items ?? []).map((i: any) => `${i?.name}: ${((i?.amountPaise ?? 0) / 100).toLocaleString('en-IN')}`) }] }, { title: 'Installments', fields: [{ label: 'Schedule', format: 'list', value: (d) => (d?.installments ?? []).map((i: any) => `${i?.label} · due ${formatDate(i?.dueDate)} · ${(i?.percentBp ?? 0) / 100}%`) }] }],
        edit: { permission: 'fees.structures.manage', when: (d) => d?.status === 'draft', path: (d) => `/fee-structures/${idOf(d)}`, form: { title: 'Edit fee structure (draft)', fields: structureFields(false), initial: structureToForm, toBody: structureToBody, check: structureCheck, liveNote: structureLiveNote } },
        actions: [
          { key: 'activate', label: 'Activate', method: 'POST', path: (d) => `/fee-structures/${idOf(d)}/activate`, permission: 'fees.structures.manage', when: (d) => d?.status === 'draft', confirm: 'Activate this fee structure? Items cannot be changed afterwards.' },
          { key: 'archive', label: 'Archive', method: 'POST', path: (d) => `/fee-structures/${idOf(d)}/archive`, permission: 'fees.structures.manage', tone: 'danger', when: (d) => d?.status !== 'archived', confirm: 'Archive this fee structure?' },
        ] as ActionDef[],
      },
    },
    {
      kind: 'report', id: 'dues', title: 'Outstanding dues', icon: 'alert-circle-outline', permission: 'fees.reports.read', path: '/fee-reports/dues', manual: false,
      params: [{ kind: 'lookup', name: 'academicSessionId', label: 'Academic session', source: academicSessionSource }, { kind: 'lookup', name: 'classId', label: 'Class', source: classSource }],
      summary: (d) => [{ label: 'Outstanding', value: d?.totals?.outstandingPaise ?? 0, format: 'money' }, { label: 'Overdue', value: d?.totals?.overduePaise ?? 0, format: 'money' }, { label: 'Students with dues', value: d?.studentCount ?? 0, format: 'number' }],
      tables: [
        { title: 'By age of dues', rows: (d) => Object.entries(d?.totals?.byBucket ?? {}).map(([bucket, paise]) => ({ bucket, paise })), columns: [{ label: 'Age', value: (r) => humanize(String(r?.bucket ?? '')) }, { label: 'Amount', value: (r) => r?.paise, format: 'money' }] },
        { title: 'Largest balances', rows: (d) => d?.students ?? [], columns: [{ label: 'Student', value: (r) => r?.name ?? 'Student' }, { label: 'Outstanding', value: (r) => r?.outstandingPaise, format: 'money' }, { label: 'Overdue', value: (r) => r?.overduePaise, format: 'money' }, { label: 'Since', value: (r) => r?.oldestDueDate, format: 'date' }] },
      ],
    },
    {
      kind: 'report', id: 'collections', title: 'Collections', icon: 'bar-chart-outline', permission: 'fees.reports.read', path: '/fee-reports/collections', manual: false,
      params: [{ kind: 'date', name: 'from', label: 'From' }, { kind: 'date', name: 'to', label: 'To' }, { kind: 'select', name: 'method', label: 'Method', options: opts([...OFFLINE, 'online']) }],
      summary: (d) => [{ label: 'Collected', value: d?.collectedPaise ?? 0, format: 'money' }, { label: 'Refunded', value: d?.refundedPaise ?? 0, format: 'money' }, { label: 'Net', value: d?.netPaise ?? 0, format: 'money' }],
      tables: [
        { title: 'By method', rows: (d) => Object.entries(d?.byMethod ?? {}).map(([method, paise]) => ({ method, paise })), columns: [{ label: 'Method', value: (r) => humanize(String(r?.method ?? '')) }, { label: 'Amount', value: (r) => r?.paise, format: 'money' }] },
        { title: 'By day', rows: (d) => Object.entries(d?.byDay ?? {}).map(([day, paise]) => ({ day, paise })), columns: [{ label: 'Day', value: (r) => r?.day, format: 'date' }, { label: 'Amount', value: (r) => r?.paise, format: 'money' }] },
      ],
    },
    {
      kind: 'report', id: 'reconciliation', title: 'Reconciliation check', icon: 'git-compare-outline', permission: 'fees.reports.read', path: '/fee-reports/reconciliation', manual: false,
      note: 'Compares the payment ledger with the stored balances. "Everything matches" means no exceptions were found.',
      summary: (d) => [{ label: 'Result', value: d?.ok ? 'Everything matches' : 'Needs attention' }, { label: 'Payments under review', value: (d?.paymentsUnderReview ?? []).length, format: 'number' }, { label: 'Online payments awaiting confirmation', value: (d?.onlinePaymentsAwaitingConfirmation ?? []).length, format: 'number' }, { label: 'Unallocated credits', value: (d?.unallocatedCredits ?? []).length, format: 'number' }, { label: 'Stuck refunds', value: (d?.stuckRefunds ?? []).length, format: 'number' }],
    },
  ],
};

// ------------------------------------------------------------------ payroll
const payroll: ModuleDef = {
  key: 'payroll', title: 'Payroll', icon: 'wallet-outline', blurb: 'Salary runs, plans and your payslips.',
  screens: [
    { kind: 'custom', id: 'payslips', title: 'My payslips', icon: 'receipt-outline', permission: 'payroll.payslips.read_own', component: MyPayslipsScreen },
    {
      kind: 'resource', id: 'runs', title: 'Payroll runs', icon: 'calendar-outline', permission: 'payroll.run.read',
      list: { path: '/payroll-runs', searchable: false, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['draft', 'calculated', 'underReview', 'approved', 'paid', 'cancelled']) }], row: { title: (r) => `Payroll ${r?.period ?? ''}`, subtitle: (r) => `${r?.staffCount ?? 0} staff`, meta: (r) => (typeof r?.netMinor === 'number' ? `Net ${(r.netMinor / 100).toLocaleString('en-IN')}` : undefined), badge: (r) => badge(r?.status) } },
      create: { path: '/payroll-runs', permission: 'payroll.run.create', form: { title: 'Start a payroll run', fields: [{ kind: 'text', name: 'period', label: 'Month (YYYY-MM)', required: true, pattern: '^\\d{4}-(0[1-9]|1[0-2])$', patternMessage: 'Use YYYY-MM, e.g. 2026-04', maxLength: 7 }] } },
      detail: {
        path: (id) => `/payroll-runs/${id}`, select: (d) => d?.run ?? d, title: (d) => `Payroll ${d?.period ?? ''}`, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Staff', value: (d) => d?.staffCount }, { label: 'Gross', value: (d) => d?.grossMinor, format: 'money' }, { label: 'Deductions', value: (d) => d?.deductionsMinor, format: 'money' }, { label: 'Net pay', value: (d) => d?.netMinor, format: 'money' }, { label: 'Paid', value: (d) => d?.paidAt, format: 'datetime' }, { label: 'Payment reference', value: (d) => d?.paymentReference }] }],
        actions: [
          { key: 'calculate', label: 'Calculate', method: 'POST', path: (d) => `/payroll-runs/${idOf(d)}/calculate`, permission: 'payroll.run.calculate', when: (d) => ['draft', 'calculated'].includes(d?.status), confirm: 'Calculate salaries from attendance and salary plans?' },
          { key: 'adjust', label: 'Add adjustment', method: 'POST', path: (d) => `/payroll-runs/${idOf(d)}/adjustments`, permission: 'payroll.run.calculate', tone: 'secondary', when: (d) => ['draft', 'calculated'].includes(d?.status), form: { title: 'Adjustment (recalculate afterwards)', fields: [{ kind: 'lookup', name: 'staffId', label: 'Staff member', required: true, source: staffSource }, { kind: 'select', name: 'type', label: 'Type', required: true, options: opts(['earning', 'deduction']) }, { kind: 'text', name: 'label', label: 'Label', required: true, minLength: 3, maxLength: 60 }, { kind: 'money', name: 'amountMinor', label: 'Amount (₹)', required: true }, { kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 5, maxLength: 300 }] } },
          { key: 'submit', label: 'Submit for approval', method: 'POST', path: (d) => `/payroll-runs/${idOf(d)}/submit-review`, permission: 'payroll.run.submit', when: (d) => d?.status === 'calculated', form: { title: 'Submit for approval', fields: [note()] } },
          { key: 'approve', label: 'Approve', method: 'POST', path: (d) => `/payroll-runs/${idOf(d)}/approve`, permission: 'payroll.run.approve', when: (d) => d?.status === 'underReview', confirm: 'Approve this payroll? The person who prepared it cannot approve it.' },
          { key: 'send-back', label: 'Send back', method: 'POST', path: (d) => `/payroll-runs/${idOf(d)}/send-back`, permission: 'payroll.run.approve', tone: 'secondary', when: (d) => d?.status === 'underReview', form: { title: 'Send back', fields: [note('What needs fixing')] } },
          { key: 'paid', label: 'Mark as paid', method: 'POST', path: (d) => `/payroll-runs/${idOf(d)}/mark-paid`, permission: 'payroll.run.mark_paid', when: (d) => d?.status === 'approved', form: { title: 'Mark as paid', fields: [{ kind: 'text', name: 'paymentReference', label: 'Bank batch / payment reference', required: true, minLength: 3, maxLength: 60 }] } },
          { key: 'cancel', label: 'Cancel run', method: 'POST', path: (d) => `/payroll-runs/${idOf(d)}/cancel`, permission: 'payroll.run.create', tone: 'danger', when: (d) => !['paid', 'cancelled'].includes(d?.status), form: { title: 'Cancel payroll run', submitLabel: 'Cancel run', fields: [{ kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 5, maxLength: 300 }] } },
        ],
      },
    },
    {
      kind: 'resource', id: 'plans', title: 'Salary plans', icon: 'layers-outline', permission: 'payroll.salary_plans.read',
      list: { path: '/salary-plans', searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['draft', 'active', 'retired']) }], row: { title: (r) => r?.name ?? guessTitle(r), subtitle: (r) => `From ${formatDate(r?.effectiveFrom)}`, badge: (r) => badge(r?.status) } },
      create: { path: '/salary-plans', permission: 'payroll.salary_plans.manage', label: 'New plan', form: { title: 'New salary plan', fields: planFields(), toBody: planToBody, check: planCheck } },
      detail: {
        path: (id) => `/salary-plans/${id}`, select: (d) => d?.plan ?? d, title: (d) => d?.name ?? 'Salary plan', badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Effective from', value: (d) => d?.effectiveFrom, format: 'date' }, { label: 'Effective until', value: (d) => d?.effectiveUntil, format: 'date' }, { label: 'Overtime per hour', value: (d) => d?.overtimeRateMinorPerHour, format: 'money' }] }, { title: 'Components', fields: [{ label: 'Pay components', format: 'list', value: (d) => (d?.components ?? []).map((c: any) => `${humanize(c?.type ?? '')}: ${c?.name} (${c?.calc === 'percent_of_basic' ? `${(c?.percentBp ?? 0) / 100}% of basic` : c?.calc === 'basic' ? 'basic' : ((c?.amountMinor ?? 0) / 100).toLocaleString('en-IN')})`) }] }],
        edit: { permission: 'payroll.salary_plans.manage', when: (d) => d?.status === 'draft', path: (d) => `/salary-plans/${idOf(d)}`, form: { title: 'Edit salary plan (draft)', fields: planFields(), initial: planToForm, toBody: planToBody, check: planCheck } },
        actions: [
          { key: 'activate', label: 'Activate', method: 'POST', path: (d) => `/salary-plans/${idOf(d)}/activate`, permission: 'payroll.salary_plans.manage', when: (d) => d?.status === 'draft', confirm: 'Activate this plan?' },
          { key: 'retire', label: 'Retire', method: 'POST', path: (d) => `/salary-plans/${idOf(d)}/retire`, permission: 'payroll.salary_plans.manage', tone: 'danger', when: (d) => d?.status === 'active', confirm: 'Retire this plan? It can no longer be assigned.' },
          { key: 'assign', label: 'Assign to staff', method: 'POST', path: (d) => `/salary-plans/${idOf(d)}/assign`, permission: 'payroll.salary_plans.manage', tone: 'secondary', when: (d) => d?.status === 'active', form: { title: 'Assign plan', fields: [{ kind: 'lookupMulti', name: 'staffIds', label: 'Staff', required: true, source: staffSource }, { kind: 'date', name: 'effectiveFrom', label: 'Effective from', required: true }] } },
        ],
      },
    },
  ],
};

// ------------------------------------------------------------------ reimbursements & expenses
const CLAIM_STATUS = ['submitted', 'approved', 'rejected', 'paid', 'cancelled'];
const claimRow = { title: (r: any) => `${r?.category ?? 'Claim'} · ${((r?.amountMinor ?? 0) / 100).toLocaleString('en-IN')}`, subtitle: (r: any) => r?.reason ?? r?.description, meta: (r: any) => formatDate(r?.expenseDate), badge: (r: any) => badge(r?.status) };
const claimFields = (expense: boolean): FieldDef[] => [
  { kind: 'date', name: 'expenseDate', label: 'Date of expense', required: true, default: 'today' }, { kind: 'money', name: 'amountMinor', label: 'Amount (₹)', required: true }, { kind: 'text', name: 'category', label: 'Category (e.g. Travel)', required: true, minLength: 2, maxLength: 40 },
  ...(expense ? [{ kind: 'text', name: 'vendorName', label: 'Vendor', maxLength: 100 } as FieldDef, { kind: 'textarea', name: 'description', label: 'Description', required: true, minLength: 5, maxLength: 500 } as FieldDef, { kind: 'select', name: 'paymentMode', label: 'Paid by', options: opts(['cash', 'bank', 'upi', 'cheque']) } as FieldDef]
    : [{ kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 5, maxLength: 500 } as FieldDef]),
];
const claimActions = (base: string, perm: { approve: string; pay: string; cancel: string }, payField: FieldDef[]): ActionDef[] => [
  { key: 'approve', label: 'Approve', method: 'POST', path: (d) => `${base}/${idOf(d)}/approve`, permission: perm.approve, when: (d) => d?.status === 'submitted', confirm: 'Approve this claim?' },
  { key: 'reject', label: 'Reject', method: 'POST', path: (d) => `${base}/${idOf(d)}/reject`, permission: perm.approve, tone: 'danger', when: (d) => d?.status === 'submitted', form: { title: 'Reject', fields: [{ kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 5, maxLength: 500 }] } },
  { key: 'pay', label: 'Mark as paid', method: 'POST', path: (d) => `${base}/${idOf(d)}/${base === '/expenses' ? 'pay' : 'mark-paid'}`, permission: perm.pay, when: (d) => d?.status === 'approved', form: { title: 'Mark as paid', fields: payField } },
  { key: 'cancel', label: 'Cancel', method: 'POST', path: (d) => `${base}/${idOf(d)}/cancel`, permission: perm.cancel, tone: 'secondary', when: (d) => d?.status === 'submitted', confirm: 'Cancel this claim?' },
];
const payFields: FieldDef[] = [{ kind: 'text', name: 'paymentReference', label: 'Payment reference', required: true, minLength: 3, maxLength: 60 }, { kind: 'select', name: 'paymentMode', label: 'Paid by', options: opts(['cash', 'bank', 'upi', 'cheque']) }];
const claimDetail = (base: string, noun: string, key: string, perm: { approve: string; pay: string; cancel: string }, extra: ActionDef[] = [], fromList = false) => ({
  fromList,
  path: (id: string) => `${base}/${id}`, select: (d: any) => d?.[key] ?? d, title: (d: any) => `${d?.category ?? noun} · ${((d?.amountMinor ?? 0) / 100).toLocaleString('en-IN')}`, badge: (d: any) => badge(d?.status),
  sections: [{ fields: [{ label: 'Date', value: (d: any) => d?.expenseDate, format: 'date' as const }, { label: 'Amount', value: (d: any) => d?.amountMinor, format: 'money' as const }, { label: 'Category', value: (d: any) => d?.category }, { label: 'Reason', value: (d: any) => d?.reason ?? d?.description }, { label: 'Vendor', value: (d: any) => d?.vendorName }, { label: 'Rejected because', value: (d: any) => d?.rejectionReason }, { label: 'Payment reference', value: (d: any) => d?.paymentReference }] }],
  actions: [...extra, ...claimActions(base, perm, payFields)],
});

const reimbursements: ModuleDef = {
  key: 'reimbursements', title: 'Reimbursements', icon: 'receipt-outline', blurb: 'Claim back money you spent for the school.',
  screens: [
    {
      kind: 'resource', id: 'my-claims', title: 'My claims', icon: 'person-outline', permission: 'reimbursements.create',
      list: { path: '/reimbursements/mine', unpaged: true, select: (d) => (Array.isArray(d) ? d : []), row: claimRow },
      create: { path: '/reimbursements', permission: 'reimbursements.create', form: { title: 'New claim', fields: claimFields(false) } },
      detail: claimDetail('/reimbursements', 'Claim', 'claim', { approve: 'reimbursements.approve', pay: 'reimbursements.mark_paid', cancel: 'reimbursements.create' }, [
        { key: 'receipt', label: 'Attach receipt', method: 'POST', path: (d) => `/reimbursements/${idOf(d)}/receipt`, permission: 'reimbursements.create', tone: 'secondary', when: (d) => ['submitted', 'approved'].includes(d?.status), form: { title: 'Attach receipt', multipart: true, fields: [{ kind: 'file', name: 'file', label: 'Photo or PDF of the receipt', required: true, accept: 'any' }] } },
      ], true),
    },
    {
      kind: 'resource', id: 'claims', title: 'All claims', icon: 'list-outline', permission: 'reimbursements.read',
      list: { path: '/reimbursements', searchable: false, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(CLAIM_STATUS) }, { kind: 'lookup', name: 'staffId', label: 'Staff member', source: staffSource }, { kind: 'date', name: 'from', label: 'From' }, { kind: 'date', name: 'to', label: 'To' }], row: claimRow },
      detail: claimDetail('/reimbursements', 'Claim', 'claim', { approve: 'reimbursements.approve', pay: 'reimbursements.mark_paid', cancel: 'reimbursements.create' }),
    },
  ],
};

const expenses: ModuleDef = {
  key: 'expenses', title: 'Expenses', icon: 'card-outline', blurb: 'Record and approve school expenses.',
  screens: [{
    kind: 'resource', id: 'expenses', title: 'Expenses', icon: 'card-outline', permission: 'expenses.read',
    list: { path: '/expenses', searchable: false, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(CLAIM_STATUS) }, { kind: 'date', name: 'from', label: 'From' }, { kind: 'date', name: 'to', label: 'To' }], row: claimRow },
    create: { path: '/expenses', permission: 'expenses.create', form: { title: 'New expense', fields: claimFields(true) } },
    detail: claimDetail('/expenses', 'Expense', 'expense', { approve: 'expenses.approve', pay: 'expenses.pay', cancel: 'expenses.create' }),
  }],
};

export const modules: ModuleDef[] = [fees, payroll, reimbursements, expenses];
