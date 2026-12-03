/**
 * Fee set-up that used to be skipped as "desktop only": categories, assignments and the invoice jobs.
 * (Fee-structure and salary-plan create/edit live on the existing `structures` and `plans` screens in defs.ts.)
 * Merged into the existing `fees` module by key; screen ids here are new.
 */
import { api, list } from '../../api/client';
import type { ModuleDef, ResourceScreen } from '../../engine/types';
import { opts } from '../../engine/types';
import { formatDate, getId, guessTitle, humanize, statusTone } from '../../lib/format';
import { studentSource } from '../../lib/sources';
import { assignCheck, assignFields, assignToBody, categoryFields, categoryToForm } from './feeSetupLogic';
import { InvoiceJobsScreen } from './feeSetupScreens';

const badge = (s: any) => (s ? { text: humanize(String(s)), tone: statusTone(s) } : undefined);
const idOf = (d: any) => getId(d);

/** The assignments API returns bare ids; look up the names for the rows on screen so the list is readable. Never throws. */
export async function withAssignmentNames(rows: any[]): Promise<any[]> {
  const studentIds = [...new Set(rows.map((r) => String(r?.studentId ?? '')).filter(Boolean))].slice(0, 40);
  const structures = await list('/fee-structures', { limit: 100 }).then((r) => new Map<string, string>(r.items.map((s: any) => [getId(s), String(s?.name ?? '')]))).catch(() => new Map<string, string>());
  const students = new Map<string, string>();
  await Promise.allSettled(studentIds.map(async (id) => {
    const s = (await api.get(`/students/${id}`)).data?.student;
    const name = [s?.firstName, s?.lastName].filter(Boolean).join(' ');
    if (name) students.set(id, s?.admissionNumber ? `${name} · ${s.admissionNumber}` : name);
  }));
  return rows.map((r) => ({ ...r, studentName: students.get(String(r?.studentId ?? '')), structureName: structures.get(String(r?.feeStructureId ?? '')) }));
}

const categories: ResourceScreen = {
  kind: 'resource', id: 'categories', title: 'Fee categories', icon: 'pricetags-outline', blurb: 'Tuition, transport and other fee heads', permission: 'fees.categories.read',
  list: {
    path: '/fee-categories', searchable: true,
    filters: [{ kind: 'select', name: 'type', label: 'Type', options: opts(['tuition', 'transport', 'examination', 'activity', 'other']) }, { kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'archived']) }],
    row: { title: (r) => r?.name ?? guessTitle(r), subtitle: (r) => [r?.code, humanize(r?.type ?? '')].filter(Boolean).join(' · '), badge: (r) => badge(r?.status) },
  },
  create: { path: '/fee-categories', permission: 'fees.categories.manage', label: 'New category', form: { title: 'New fee category', fields: categoryFields(true) } },
  detail: {
    path: (id) => `/fee-categories/${id}`, fromList: true, select: (d) => d, title: (d) => d?.name ?? 'Fee category', badge: (d) => badge(d?.status),
    sections: [{ fields: [{ label: 'Code', value: (d) => d?.code }, { label: 'Type', value: (d) => humanize(d?.type ?? '') }, { label: 'Status', value: (d) => d?.status, format: 'status' }] }],
    edit: { permission: 'fees.categories.manage', when: (d) => d?.status !== 'archived', path: (d) => `/fee-categories/${idOf(d)}`, form: { title: 'Edit fee category', fields: categoryFields(false), initial: categoryToForm } },
    actions: [{ key: 'archive', label: 'Archive', method: 'DELETE', path: (d) => `/fee-categories/${idOf(d)}`, permission: 'fees.categories.manage', tone: 'danger', when: (d) => d?.status !== 'archived', confirm: 'Archive this category? The server refuses if a draft or active fee structure still uses it.', after: 'back' }],
  },
};

const assignments: ResourceScreen = {
  kind: 'resource', id: 'assignments', title: 'Fee assignments', icon: 'people-circle-outline', blurb: 'Who is on which fee structure', permission: 'fees.structures.read',
  list: {
    path: '/fee-assignments', searchable: false, enrich: withAssignmentNames,
    filters: [
      { kind: 'lookup', name: 'feeStructureId', label: 'Fee structure', source: { path: '/fee-structures', searchParam: false, label: (r: any) => r?.name ?? 'Fee structure' } },
      { kind: 'lookup', name: 'studentId', label: 'Student', source: studentSource },
      { kind: 'select', name: 'status', label: 'Status', options: opts(['active', 'cancelled']) },
    ],
    select: (d) => (Array.isArray(d) ? d : d?.assignments ?? []),
    row: { title: (r) => r?.studentName ?? 'Student', subtitle: (r) => r?.structureName ?? 'Fee structure', meta: (r) => `Assigned ${formatDate(r?.createdAt)}`, badge: (r) => badge(r?.status) },
    emptyText: 'No assignments match.',
  },
  create: { path: '/fee-assignments', permission: 'fees.assignments.manage', label: 'Assign', form: { title: 'Assign a fee structure', submitLabel: 'Assign', fields: assignFields(), toBody: assignToBody, check: assignCheck } },
  detail: {
    path: (id) => `/fee-assignments/${id}`, fromList: true, select: (d) => d, title: (d) => d?.studentName ?? 'Fee assignment', subtitle: (d) => d?.structureName, badge: (d) => badge(d?.status),
    sections: [{ fields: [{ label: 'Student', value: (d) => d?.studentName }, { label: 'Fee structure', value: (d) => d?.structureName }, { label: 'Assigned on', value: (d) => d?.createdAt, format: 'date' }, { label: 'Status', value: (d) => d?.status, format: 'status' }] }],
    actions: [{ key: 'cancel', label: 'Cancel assignment', method: 'POST', path: (d) => `/fee-assignments/${idOf(d)}/cancel`, permission: 'fees.assignments.manage', tone: 'danger', when: (d) => d?.status === 'active', confirm: 'Cancel this assignment? If invoices already exist the server refuses; void them instead.', after: 'back' }],
  },
};

const feeSetup: ModuleDef = {
  key: 'fees', title: 'Fees & payments', icon: 'cash-outline',
  screens: [
    categories,
    assignments,
    { kind: 'custom', id: 'invoice-jobs', title: 'Invoice jobs', icon: 'documents-outline', blurb: 'Create installment invoices, add late fees', anyPermission: ['fees.invoices.create', 'fees.invoices.adjust'], component: InvoiceJobsScreen },
  ],
};

export const modules: ModuleDef[] = [feeSetup];
