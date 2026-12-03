import type { ActionDef, DetailDef, FieldDef, ModuleDef, LookupSource } from '../../engine/types';
import { opts } from '../../engine/types';
import { formatDate, formatMoney, humanize, statusTone } from '../../lib/format';
import { staffSource, studentSource } from '../../lib/sources';
import { PARTY_TYPES, VOUCHER_TYPE_OPTIONS, accountToBody, statementAmount, voucherCan, voucherCheck, voucherNote, voucherToBody, voucherToForm } from './accountingLogic';
import { BudgetsScreen, PeriodsScreen, SetupChartScreen } from './accountingScreens';
import { procVendorSource } from './procurementScreens';

const badge = (s: any) => (s ? { text: humanize(String(s)), tone: statusTone(s) } : undefined);
const idOf = (d: any) => d?._id ?? d?.id;
const d10 = (v: any) => (v ? String(v).slice(0, 10) : '');
const reasonField: FieldDef = { kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 5, maxLength: 500 };
const V = '/accounting/vouchers';

export const accountSource: LookupSource = { path: '/accounting/accounts', query: { status: 'active', postable: 'true' }, label: (r) => [r?.code, r?.name].filter(Boolean).join(' · ') || 'Account' };
const groupSource: LookupSource = { path: '/accounting/accounts', query: { postable: 'false' }, label: (r) => [r?.code, r?.name].filter(Boolean).join(' · ') || 'Group' };
const yearSource: LookupSource = { path: '/accounting/financial-years', searchParam: false, noLimit: true, label: (r) => `${r?.name ?? 'Year'}${r?.status === 'closed' ? ' (closed)' : ''}` };

const lineFields: FieldDef = { kind: 'lines', name: 'lines', label: 'Lines (at least two)', required: true, minItems: 2, itemLabel: 'Line', item: [
  { kind: 'lookup', name: 'accountId', label: 'Account', required: true, source: accountSource },
  { kind: 'money', name: 'debitMinor', label: 'Debit (₹)' }, { kind: 'money', name: 'creditMinor', label: 'Credit (₹)' },
  { kind: 'text', name: 'memo', label: 'Memo', maxLength: 200 },
  { kind: 'select', name: 'partyType', label: 'Party (needed on payable/receivable accounts)', options: PARTY_TYPES },
  { kind: 'lookup', name: 'partyVendorId', label: 'Vendor', source: procVendorSource, showWhen: (v) => v.partyType === 'vendor' },
  { kind: 'lookup', name: 'partyStudentId', label: 'Student', source: studentSource, showWhen: (v) => v.partyType === 'student' },
  { kind: 'lookup', name: 'partyStaffId', label: 'Staff member', source: staffSource, showWhen: (v) => v.partyType === 'staff' },
] };
const headFields: FieldDef[] = [
  { kind: 'date', name: 'date', label: 'Date', required: true }, { kind: 'textarea', name: 'narration', label: 'What is this for', required: true, maxLength: 500 }, { kind: 'text', name: 'reference', label: 'Reference (cheque no., bill no.)', maxLength: 60 },
];

const voucherActions: ActionDef[] = [
  { key: 'submit', label: 'Send for approval', method: 'POST', path: (d) => `${V}/${idOf(d)}/submit`, permission: 'accounting.vouchers.create', when: (d) => voucherCan(d?.status).submit, confirm: 'Send this voucher for approval?' },
  { key: 'approve', label: 'Approve', method: 'POST', path: (d) => `${V}/${idOf(d)}/approve`, permission: 'accounting.vouchers.approve', when: (d) => voucherCan(d?.status).approve, confirm: 'Approve this voucher? You cannot approve one you prepared.' },
  { key: 'reject', label: 'Reject', method: 'POST', path: (d) => `${V}/${idOf(d)}/reject`, permission: 'accounting.vouchers.approve', when: (d) => voucherCan(d?.status).reject, tone: 'danger', form: { title: 'Reject voucher', submitLabel: 'Reject', fields: [reasonField] } },
  { key: 'post', label: 'Post to the books', method: 'POST', path: (d) => `${V}/${idOf(d)}/post`, permission: 'accounting.vouchers.post', when: (d) => voucherCan(d?.status).post, confirm: 'Post this voucher? Posted vouchers can only be reversed, not edited.' },
  { key: 'reverse', label: 'Reverse', method: 'POST', path: (d) => `${V}/${idOf(d)}/reverse`, permission: 'accounting.vouchers.reverse', when: (d) => voucherCan(d?.status).reverse, tone: 'danger', form: { title: 'Reverse voucher', submitLabel: 'Reverse', fields: [{ kind: 'date', name: 'date', label: 'Reversal date', required: true, default: 'today' }, reasonField] } },
  { key: 'withdraw', label: 'Withdraw', method: 'POST', path: (d) => `${V}/${idOf(d)}/withdraw`, permission: 'accounting.vouchers.create', when: (d) => voucherCan(d?.status).withdraw, tone: 'secondary', confirm: 'Take this voucher back to draft?' },
  { key: 'cancel', label: 'Cancel voucher', method: 'POST', path: (d) => `${V}/${idOf(d)}/cancel`, permission: 'accounting.vouchers.create', when: (d) => voucherCan(d?.status).cancel, tone: 'danger', confirm: 'Cancel this voucher?' },
  { key: 'attach', label: 'Attach a file', method: 'POST', path: (d) => `${V}/${idOf(d)}/attachments`, permission: 'accounting.vouchers.create', tone: 'secondary', form: { title: 'Attach a file', multipart: true, fields: [{ kind: 'file', name: 'file', label: 'Photo or PDF', required: true, accept: 'any' }, { kind: 'select', name: 'category', label: 'Type', options: opts(['attachment', 'invoice', 'other']), default: 'attachment' }] } },
];
const voucherDetail: DetailDef = {
  path: (id) => `${V}/${id}`, select: (d) => d?.voucher ?? d, title: (d) => d?.voucherNumber ?? 'Voucher', subtitle: (d) => d?.narration, badge: (d) => badge(d?.status),
  sections: [
    { fields: [{ label: 'Type', value: (d) => humanize(d?.type ?? '') }, { label: 'Date', value: (d) => d?.date, format: 'date' }, { label: 'Amount', value: (d) => (d?.totalMinor != null ? formatMoney(d.totalMinor) : undefined) }, { label: 'Reference', value: (d) => d?.reference }, { label: 'Rejected because', value: (d) => d?.rejectionReason }] },
    { title: 'Lines', fields: [{ label: 'Entries', value: (d) => (d?.lines ?? []).map((l: any) => `${l.accountCode ?? ''} ${l.accountName ?? ''}: ${l.debitMinor ? `Dr ${formatMoney(l.debitMinor)}` : `Cr ${formatMoney(l.creditMinor)}`}${l.memo ? ` (${l.memo})` : ''}`), format: 'list' }] },
    { title: 'History', fields: [{ label: 'Steps', value: (d) => (d?.history ?? []).map((h: any) => `${formatDate(h.at)} · ${humanize(h.status ?? '')}${h.note ? ` · ${h.note}` : ''}`), format: 'list' }] },
  ],
  edit: { permission: 'accounting.vouchers.create', path: (d) => `${V}/${idOf(d)}`, form: { title: 'Edit voucher', toBody: (b) => { const { type: _t, ...rest } = voucherToBody(b); return rest; }, fields: [...headFields, lineFields], initial: voucherToForm, liveNote: voucherNote, check: voucherCheck } },
  actions: voucherActions,
};
const voucherRow = { title: (r: any) => r?.voucherNumber ?? 'Voucher', subtitle: (r: any) => r?.narration, meta: (r: any) => `${humanize(r?.type ?? '')} · ${formatDate(r?.date)}`, amount: (r: any) => r?.totalMinor, badge: (r: any) => badge(r?.status) };
const readAny = ['accounting.vouchers.read', 'accounting.vouchers.create'];

const reportParam = { account: { kind: 'lookup', name: 'accountId', label: 'Account', required: true, source: accountSource } as FieldDef, from: { kind: 'date', name: 'from', label: 'From (optional)' } as FieldDef, to: { kind: 'date', name: 'to', label: 'To (optional)' } as FieldDef };
const ledgerTable = (title: string) => ({ title, rows: (d: any) => d?.lines ?? [], columns: [{ label: 'Date', value: (r: any) => r?.date, format: 'date' as const }, { label: 'Voucher', value: (r: any) => r?.voucherNumber }, { label: 'For', value: (r: any) => r?.narration }, { label: 'Debit', value: (r: any) => r?.debitMinor || '', format: 'money' as const }, { label: 'Credit', value: (r: any) => r?.creditMinor || '', format: 'money' as const }, { label: 'Balance', value: (r: any) => r?.runningMinor, format: 'money' as const }] });
const lineTable = (title: string, key: string) => ({ title, rows: (d: any) => d?.[key] ?? [], columns: [{ label: 'Account', value: (r: any) => `${r?.code ?? ''} ${r?.name ?? ''}` }, { label: 'Amount', value: (r: any) => r?.amountMinor, format: 'money' as const }] });

export const accounting: ModuleDef = {
  key: 'accounting', title: 'Accounting', icon: 'calculator-outline', blurb: 'Vouchers, ledgers and statements.', featured: true,
  screens: [
    {
      kind: 'resource', id: 'vouchers', title: 'Vouchers', icon: 'documents-outline', anyPermission: readAny,
      list: { path: `${V}`, select: (d) => d?.vouchers ?? [], searchable: true, filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['draft', 'submitted', 'approved', 'posted', 'rejected', 'cancelled', 'reversed']) }, { kind: 'select', name: 'type', label: 'Type', options: opts(['receipt', 'payment', 'journal', 'contra', 'expense', 'bill', 'invoice']) }, { kind: 'date', name: 'from', label: 'From' }, { kind: 'date', name: 'to', label: 'To' }, { kind: 'lookup', name: 'accountId', label: 'Account', source: accountSource }, { kind: 'select', name: 'mine', label: 'Whose', options: [{ value: 'true', label: 'Only mine' }] }], row: voucherRow },
      create: { path: V, permission: 'accounting.vouchers.create', label: 'New voucher', form: { title: 'New voucher (saved as a draft)', toBody: voucherToBody, fields: [{ kind: 'select', name: 'type', label: 'Type', required: true, options: VOUCHER_TYPE_OPTIONS }, ...headFields, lineFields], liveNote: voucherNote, check: voucherCheck } },
      detail: voucherDetail,
    },
    { kind: 'resource', id: 'to-approve', title: 'Vouchers to approve', icon: 'checkmark-circle-outline', permission: 'accounting.vouchers.approve', list: { path: V, query: { status: 'submitted' }, select: (d) => d?.vouchers ?? [], row: voucherRow }, detail: voucherDetail },
    { kind: 'resource', id: 'to-post', title: 'Ready to post', icon: 'send-outline', permission: 'accounting.vouchers.post', list: { path: V, query: { status: 'approved' }, select: (d) => d?.vouchers ?? [], row: voucherRow }, detail: voucherDetail },
    {
      kind: 'resource', id: 'accounts', title: 'Chart of accounts', icon: 'list-outline', anyPermission: ['accounting.accounts.read', 'accounting.vouchers.create'],
      list: { path: '/accounting/accounts', unpaged: true, select: (d) => d?.accounts ?? [], searchable: true, filters: [{ kind: 'select', name: 'type', label: 'Type', options: opts(['asset', 'liability', 'equity', 'income', 'expense']) }, { kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'inactive']) }, { kind: 'select', name: 'postable', label: 'Kind', options: [{ value: 'true', label: 'Accounts' }, { value: 'false', label: 'Groups' }] }], row: { title: (r) => `${r?.code ?? ''} · ${r?.name ?? 'Account'}`, subtitle: (r) => [humanize(r?.type ?? ''), r?.isGroup ? 'Group' : '', r?.cashBank ? humanize(r.cashBank) : '', r?.control ? `${humanize(r.control)} control` : ''].filter(Boolean).join(' · '), badge: (r) => (r?.status === 'inactive' ? badge('inactive') : undefined) } },
      create: { path: '/accounting/accounts', permission: 'accounting.accounts.manage', label: 'Add account', form: { title: 'Add an account', toBody: accountToBody, fields: [
        { kind: 'text', name: 'code', label: 'Code', required: true, maxLength: 20, help: 'Letters, digits, dot and dash' }, { kind: 'text', name: 'name', label: 'Name', required: true, maxLength: 100 },
        { kind: 'select', name: 'type', label: 'Type', required: true, options: opts(['asset', 'liability', 'equity', 'income', 'expense']) }, { kind: 'lookup', name: 'parentId', label: 'Under group', source: groupSource },
        { kind: 'switch', name: 'isGroup', label: 'This is a group (cannot be posted to)' }, { kind: 'select', name: 'cashBank', label: 'Cash or bank', options: opts(['cash', 'bank']) }, { kind: 'select', name: 'control', label: 'Payable or receivable control', options: opts(['payable', 'receivable']) }, { kind: 'textarea', name: 'description', label: 'Notes', maxLength: 300 }] } },
      detail: { path: (id) => `/accounting/accounts/${id}`, select: (d) => d?.account ?? d, title: (d) => `${d?.code ?? ''} · ${d?.name ?? 'Account'}`, subtitle: (d) => humanize(d?.type ?? ''), badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Group', value: (d) => d?.isGroup, format: 'bool' }, { label: 'Cash or bank', value: (d) => (d?.cashBank ? humanize(d.cashBank) : undefined) }, { label: 'Control account', value: (d) => (d?.control ? humanize(d.control) : undefined) }, { label: 'Notes', value: (d) => d?.description }] }],
        edit: { permission: 'accounting.accounts.manage', path: (d) => `/accounting/accounts/${idOf(d)}`, form: { title: 'Edit account', initial: (d) => ({ name: d?.name ?? '', description: d?.description ?? '', status: d?.status }), toBody: (b) => { const o = { ...b }; if (o.description === '') delete o.description; return o; }, fields: [{ kind: 'text', name: 'name', label: 'Name', maxLength: 100 }, { kind: 'textarea', name: 'description', label: 'Notes', maxLength: 300 }, { kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'inactive']) }] } } },
    },
    { kind: 'custom', id: 'setup-chart', title: 'Set up chart of accounts', icon: 'construct-outline', blurb: 'Standard accounts for a school', permission: 'accounting.accounts.manage', component: SetupChartScreen },
    {
      kind: 'resource', id: 'years', title: 'Financial years', icon: 'calendar-outline', anyPermission: ['accounting.periods.read', 'accounting.vouchers.create'],
      list: { path: '/accounting/financial-years', unpaged: true, select: (d) => d?.financialYears ?? [], row: { title: (r) => r?.name ?? 'Year', subtitle: (r) => `${formatDate(r?.startDate)} to ${formatDate(r?.endDate)}`, badge: (r) => badge(r?.status) } },
      create: { path: '/accounting/financial-years', permission: 'accounting.periods.manage', label: 'Add year', form: { title: 'Add a financial year', fields: [{ kind: 'text', name: 'name', label: 'Name (e.g. 2026-27)', required: true, maxLength: 20 }, { kind: 'date', name: 'startDate', label: 'Starts', required: true }, { kind: 'date', name: 'endDate', label: 'Ends', required: true }] } },
      detail: { path: (id) => `/accounting/financial-years/${id}`, select: (d) => ({ ...(d?.financialYear ?? {}), periodCount: (d?.periods ?? []).length, openPeriods: (d?.periods ?? []).filter((p: any) => p.status === 'open').length, openingBalanceLines: d?.openingBalanceLines }), title: (d) => d?.name ?? 'Financial year', subtitle: (d) => `${formatDate(d?.startDate)} to ${formatDate(d?.endDate)}`, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Months', value: (d) => d?.periodCount }, { label: 'Months still open', value: (d) => d?.openPeriods }, { label: 'Opening balance lines', value: (d) => d?.openingBalanceLines }, { label: 'Closed on', value: (d) => d?.closedAt, format: 'datetime' }] }],
        actions: [
          { key: 'close', label: 'Close year', method: 'POST', path: (d) => `/accounting/financial-years/${idOf(d)}/close`, permission: 'accounting.periods.lock', when: (d) => d?.status === 'open', tone: 'danger', confirm: 'Close this financial year? Every month must be locked first.' },
          { key: 'reopen', label: 'Reopen year', method: 'POST', path: (d) => `/accounting/financial-years/${idOf(d)}/reopen`, permission: 'accounting.periods.reopen', when: (d) => d?.status === 'closed', tone: 'secondary', form: { title: 'Reopen year', fields: [reasonField] } },
          { key: 'carry', label: 'Carry balances forward', method: 'POST', path: (d) => `/accounting/financial-years/${idOf(d)}/carry-forward`, permission: 'accounting.periods.manage', when: (d) => d?.status === 'closed', tone: 'secondary', form: { title: 'Carry forward to the next year', fields: [{ kind: 'lookup', name: 'nextFinancialYearId', label: 'Next year', required: true, source: yearSource }, { kind: 'lookup', name: 'surplusAccountId', label: 'Account for the surplus (equity)', required: true, source: { path: '/accounting/accounts', query: { type: 'equity', status: 'active', postable: 'true' }, label: (r) => [r?.code, r?.name].filter(Boolean).join(' · ') } }] } },
        ] },
    },
    { kind: 'custom', id: 'periods', title: 'Lock or reopen months', icon: 'lock-closed-outline', blurb: 'Stop postings to a closed month', anyPermission: ['accounting.periods.lock', 'accounting.periods.reopen'], component: PeriodsScreen },
    { kind: 'custom', id: 'budgets', title: 'Budgets', icon: 'wallet-outline', blurb: 'Yearly amounts by account', permission: 'accounting.budgets.read', component: BudgetsScreen },
    {
      kind: 'resource', id: 'statements', title: 'Bank statements', icon: 'card-outline', permission: 'accounting.reconciliation.read',
      list: { path: '/accounting/bank-statements', select: (d) => d?.statements ?? [], filters: [{ kind: 'lookup', name: 'accountId', label: 'Bank account', source: accountSource }], row: { title: (r) => r?.name ?? 'Statement', subtitle: (r) => `${formatDate(r?.periodFrom)} to ${formatDate(r?.periodTo)}`, meta: (r) => `Closing ${formatMoney(r?.closingBalanceMinor)}` } },
      detail: { path: (id) => `/accounting/bank-statements/${id}`, select: (d) => ({ ...(d?.statement ?? {}), counts: d?.counts }), title: (d) => d?.name ?? 'Statement', subtitle: (d) => `${formatDate(d?.periodFrom)} to ${formatDate(d?.periodTo)}`,
        sections: [{ fields: [{ label: 'Opening balance', value: (d) => (d?.openingBalanceMinor != null ? formatMoney(d.openingBalanceMinor) : undefined) }, { label: 'Closing balance', value: (d) => (d?.closingBalanceMinor != null ? formatMoney(d.closingBalanceMinor) : undefined) }, { label: 'Unmatched lines', value: (d) => d?.counts?.unmatched ?? 0 }, { label: 'Matched lines', value: (d) => d?.counts?.matched ?? 0 }, { label: 'Ignored lines', value: (d) => d?.counts?.ignored ?? 0 }] }] },
    },
    {
      kind: 'resource', id: 'statement-lines', title: 'Match bank lines', icon: 'git-compare-outline', blurb: 'Tie bank entries to posted vouchers', permission: 'accounting.reconciliation.read',
      list: { path: '/accounting/bank-statement-lines', select: (d) => d?.lines ?? [], filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['unmatched', 'matched', 'ignored']) }, { kind: 'lookup', name: 'accountId', label: 'Bank account', source: accountSource }, { kind: 'select', name: 'duplicates', label: 'Duplicates', options: [{ value: 'true', label: 'Possible duplicates only' }] }], row: { title: (r) => r?.description ?? r?.reference ?? 'Bank entry', subtitle: (r) => `${formatDate(r?.date)}${r?.reference ? ` · ${r.reference}` : ''}`, amount: (r) => statementAmount(r), badge: (r) => badge(r?.status) } },
      detail: { path: (id) => `/accounting/bank-statement-lines/${id}`, fromList: true, select: (d) => d, title: (d) => d?.description ?? d?.reference ?? 'Bank entry', subtitle: (d) => formatDate(d?.date), badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Deposit', value: (d) => (d?.creditMinor ? formatMoney(d.creditMinor) : undefined) }, { label: 'Withdrawal', value: (d) => (d?.debitMinor ? formatMoney(d.debitMinor) : undefined) }, { label: 'Reference', value: (d) => d?.reference }, { label: 'Matched on', value: (d) => d?.matchedAt, format: 'datetime' }, { label: 'Ignored because', value: (d) => d?.ignoreReason }, { label: 'Looks like a duplicate', value: (d) => !!d?.duplicateOf, format: 'bool' }] }],
        actions: [
          { key: 'match', label: 'Match to a voucher', method: 'POST', path: (d) => `/accounting/bank-statement-lines/${idOf(d)}/match`, permission: 'accounting.reconciliation.manage', when: (d) => d?.status === 'unmatched', form: { title: 'Match to a posted voucher', fields: [{ kind: 'lookup', name: 'voucherId', label: 'Suggested vouchers (same amount, nearest date)', required: true, source: { path: (c) => `/accounting/bank-statement-lines/${idOf(c.item)}/suggestions`, searchParam: false, noLimit: true, value: (r) => String(r?.voucherId), label: (r) => `${r?.voucherNumber ?? 'Voucher'} · ${formatDate(r?.date)} · ${formatMoney(r?.debitMinor || r?.creditMinor)}${r?.narration ? ` · ${r.narration}` : ''}` } }] } },
          { key: 'ignore', label: 'Ignore', method: 'POST', path: (d) => `/accounting/bank-statement-lines/${idOf(d)}/ignore`, permission: 'accounting.reconciliation.manage', when: (d) => d?.status === 'unmatched', tone: 'secondary', form: { title: 'Ignore this entry', fields: [reasonField] } },
          { key: 'unmatch', label: 'Undo match', method: 'POST', path: (d) => `/accounting/bank-statement-lines/${idOf(d)}/unmatch`, permission: 'accounting.reconciliation.manage', when: (d) => d?.status === 'matched', tone: 'danger', confirm: 'Undo this match?' },
        ] },
    },
    {
      kind: 'report', id: 'reconciliation', title: 'Bank reconciliation', icon: 'swap-horizontal-outline', blurb: 'Book balance against the bank statement', permission: 'accounting.reconciliation.read', path: '/accounting/bank-reconciliation',
      params: [{ kind: 'lookup', name: 'accountId', label: 'Bank account', required: true, source: accountSource }, { kind: 'date', name: 'asOf', label: 'As of (optional)' }],
      summary: (d) => [{ label: 'Book balance', value: d?.bookBalanceMinor, format: 'money' }, { label: 'Statement closing', value: d?.statementClosingMinor, format: 'money' }, { label: 'Difference', value: d?.differenceMinor, format: 'money' }, { label: 'Reconciled', value: d?.reconciled ? 'Yes' : 'No', format: 'text' }, { label: 'Unmatched statement lines', value: d?.unmatchedStatementLines ?? 0, format: 'number' }, { label: 'Unreconciled book entries', value: d?.unreconciledBookLines ?? 0, format: 'number' }],
      tables: [{ title: 'Adjustments', rows: (d) => [['Deposits in transit', d?.depositsInTransitMinor], ['Cheques not yet cleared', d?.outstandingPaymentsMinor], ['Unmatched deposits', d?.unmatchedDepositsMinor], ['Unmatched withdrawals', d?.unmatchedWithdrawalsMinor], ['Expected book balance', d?.expectedBookMinor]].map(([label, v]: any) => ({ label, v })), columns: [{ label: 'Item', value: (r) => r.label }, { label: 'Amount', value: (r) => r.v ?? 0, format: 'money' }] }],
    },
    {
      kind: 'report', id: 'trial-balance', title: 'Trial balance', icon: 'scale-outline', permission: 'accounting.reports.read', path: '/accounting/reports/trial-balance', params: [{ kind: 'date', name: 'asOf', label: 'As of (optional)' }], manual: false,
      summary: (d) => [{ label: 'Debits', value: d?.totals?.debitMinor, format: 'money' }, { label: 'Credits', value: d?.totals?.creditMinor, format: 'money' }, { label: 'Balanced', value: d?.balanced ? 'Yes' : 'No', format: 'text' }],
      tables: [{ title: 'Accounts', rows: (d) => d?.rows ?? [], columns: [{ label: 'Account', value: (r) => `${r?.code ?? ''} ${r?.name ?? ''}` }, { label: 'Debit', value: (r) => r?.closingDebitMinor || '', format: 'money' }, { label: 'Credit', value: (r) => r?.closingCreditMinor || '', format: 'money' }] }],
    },
    {
      kind: 'report', id: 'ledger', title: 'Account ledger', icon: 'book-outline', permission: 'accounting.reports.read', path: '/accounting/reports/general-ledger', params: [reportParam.account, reportParam.from, reportParam.to],
      summary: (d) => [{ label: 'Opening', value: d?.openingMinor, format: 'money' }, { label: 'Debits', value: d?.totals?.debitMinor, format: 'money' }, { label: 'Credits', value: d?.totals?.creditMinor, format: 'money' }, { label: 'Closing', value: d?.closingMinor, format: 'money' }],
      note: 'Long ledgers are cut short by the server; narrow the dates to see everything.', tables: [ledgerTable('Entries')],
    },
    {
      kind: 'report', id: 'cash-book', title: 'Cash and bank book', icon: 'cash-outline', permission: 'accounting.reports.read', path: '/accounting/reports/cash-book', params: [{ ...reportParam.account, label: 'Cash or bank account' } as FieldDef, reportParam.from, reportParam.to],
      summary: (d) => [{ label: 'Opening', value: d?.openingMinor, format: 'money' }, { label: 'Received', value: d?.totals?.debitMinor, format: 'money' }, { label: 'Paid', value: d?.totals?.creditMinor, format: 'money' }, { label: 'Closing', value: d?.closingMinor, format: 'money' }],
      tables: [{ title: 'Day by day', rows: (d) => d?.daily ?? [], columns: [{ label: 'Date', value: (r) => r?.date, format: 'date' }, { label: 'Received', value: (r) => r?.debitMinor || '', format: 'money' }, { label: 'Paid', value: (r) => r?.creditMinor || '', format: 'money' }, { label: 'Balance', value: (r) => r?.closingMinor, format: 'money' }] }, ledgerTable('Entries')],
    },
    {
      kind: 'report', id: 'income-expenditure', title: 'Income and expenditure', icon: 'trending-up-outline', permission: 'accounting.reports.read', path: '/accounting/reports/income-expenditure', params: [reportParam.from, reportParam.to], manual: false,
      summary: (d) => [{ label: 'Income', value: d?.totals?.incomeMinor, format: 'money' }, { label: 'Expenditure', value: d?.totals?.expenditureMinor, format: 'money' }, { label: 'Surplus', value: d?.totals?.surplusMinor, format: 'money' }],
      tables: [lineTable('Income', 'income'), lineTable('Expenditure', 'expenditure')],
    },
    {
      kind: 'report', id: 'balance-sheet', title: 'Balance sheet', icon: 'receipt-outline', permission: 'accounting.reports.read', path: '/accounting/reports/balance-sheet', params: [{ kind: 'date', name: 'asOf', label: 'As of (optional)' }], manual: false,
      summary: (d) => [{ label: 'Assets', value: d?.totals?.assetsMinor, format: 'money' }, { label: 'Liabilities', value: d?.totals?.liabilitiesMinor, format: 'money' }, { label: 'Equity (with surplus)', value: d?.totals?.equityMinor, format: 'money' }, { label: 'Balanced', value: d?.balanced ? 'Yes' : 'No', format: 'text' }],
      tables: [lineTable('Assets', 'assets'), lineTable('Liabilities', 'liabilities'), lineTable('Equity', 'equity')],
    },
    {
      kind: 'report', id: 'budget-vs-actual', title: 'Budget against actual', icon: 'bar-chart-outline', permission: 'accounting.reports.read', path: '/accounting/reports/budget-vs-actual', params: [reportParam.from, reportParam.to], manual: false,
      summary: (d) => [{ label: 'Income budget', value: d?.totals?.incomeBudgetMinor, format: 'money' }, { label: 'Income actual', value: d?.totals?.incomeActualMinor, format: 'money' }, { label: 'Spending budget', value: d?.totals?.expenditureBudgetMinor, format: 'money' }, { label: 'Spending actual', value: d?.totals?.expenditureActualMinor, format: 'money' }],
      tables: [{ title: 'By account', rows: (d) => d?.rows ?? [], columns: [{ label: 'Account', value: (r) => `${r?.code ?? ''} ${r?.name ?? ''}` }, { label: 'Budget', value: (r) => r?.budgetMinor, format: 'money' }, { label: 'Actual', value: (r) => r?.actualMinor, format: 'money' }, { label: 'Variance', value: (r) => r?.varianceMinor, format: 'money' }] }],
    },
    {
      kind: 'report', id: 'outstanding', title: 'Money owed', icon: 'hourglass-outline', blurb: 'Payables and receivables by age', permission: 'accounting.reports.read', path: '/accounting/reports/outstanding',
      params: [{ kind: 'select', name: 'kind', label: 'Which', required: true, options: [{ value: 'payable', label: 'We owe vendors (payables)' }, { value: 'receivable', label: 'Owed to us (receivables)' }], default: 'payable' }, { kind: 'date', name: 'asOf', label: 'As of (optional)' }],
      summary: (d) => [{ label: 'Total outstanding', value: d?.totals?.outstandingMinor, format: 'money' }, { label: '0-30 days', value: d?.totals?.buckets?.current ?? 0, format: 'money' }, { label: '31-60 days', value: d?.totals?.buckets?.d31_60 ?? 0, format: 'money' }, { label: '61-90 days', value: d?.totals?.buckets?.d61_90 ?? 0, format: 'money' }, { label: 'Over 90 days', value: d?.totals?.buckets?.over90 ?? 0, format: 'money' }],
      note: 'Balances carried forward from an earlier year have no party and are not included.',
      tables: [{ title: 'By party', rows: (d) => d?.parties ?? [], columns: [{ label: 'Party', value: (r) => r?.partyName ?? `${humanize(r?.partyType ?? '')} ${String(r?.partyId ?? '').slice(-6)}` }, { label: 'Outstanding', value: (r) => r?.outstandingMinor, format: 'money' }, { label: 'Over 90 days', value: (r) => r?.buckets?.over90 ?? 0, format: 'money' }] }],
    },
  ],
};
