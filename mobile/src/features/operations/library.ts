import type { ActionDef, FieldDef, LookupSource, ModuleDef } from '../../engine/types';
import { opts } from '../../engine/types';
import { formatDate, formatMoney, humanize, statusTone } from '../../lib/format';

const badge = (s: any) => (s ? { text: humanize(String(s)), tone: statusTone(s) } : undefined);
const idOf = (d: any) => d?._id ?? d?.id;

/** "A, B" -> ['A','B'] (empty entries dropped, max 10). */
export const splitList = (text: string, max = 50): string[] => String(text ?? '').split(/[,;\n]+/).map((s) => s.trim()).filter(Boolean).slice(0, max);
export const bookToBody = (b: any) => {
  const out = { ...b };
  if (typeof out.authors === 'string') out.authors = splitList(out.authors, 10);
  if (typeof out.copies === 'string') out.copies = splitList(out.copies.replace(/\s+/g, ','), 50);
  if (Array.isArray(out.authors) && !out.authors.length) delete out.authors;
  if (Array.isArray(out.copies) && !out.copies.length) delete out.copies;
  return out;
};
/** Return form: a damage charge only applies when the book is damaged. */
export const returnToBody = (b: any) => (b?.condition === 'damaged' ? b : { condition: 'good', ...(b?.note ? { note: b.note } : {}) });

const borrowerSource = (type: 'student' | 'staff'): LookupSource => ({ path: '/library-loans/borrowers', query: { type }, minSearch: 3, noLimit: true, label: (r) => `${r?.name ?? 'Person'}${r?.code ? ` (${r.code})` : ''}${r?.className ? ` · ${r.className}` : ''}` });

const bookFields = (create: boolean): FieldDef[] => [
  { kind: 'text', name: 'title', label: 'Title', required: true, maxLength: 200 },
  { kind: 'text', name: 'authors', label: 'Authors (comma separated)', maxLength: 500 },
  ...(create ? [{ kind: 'text', name: 'isbn', label: 'ISBN', pattern: '^[0-9Xx-]{10,17}$', patternMessage: 'Enter a valid ISBN (10 to 17 digits)', maxLength: 17 } as FieldDef] : []),
  { kind: 'text', name: 'publisher', label: 'Publisher', maxLength: 100 }, { kind: 'text', name: 'category', label: 'Category', maxLength: 50 },
  { kind: 'text', name: 'language', label: 'Language', maxLength: 30 }, { kind: 'text', name: 'shelfLocation', label: 'Shelf', maxLength: 50 },
  { kind: 'money', name: 'priceMinor', label: 'Price (₹)' },
  ...(create ? [{ kind: 'textarea', name: 'copies', label: 'Accession numbers (separate with commas or new lines)', help: 'One per physical copy, e.g. B-1001, B-1002' } as FieldDef] : []),
];

export const library: ModuleDef = {
  key: 'library', title: 'Library', icon: 'library-outline', blurb: 'Books, issue and return, fines.', featured: true,
  screens: [
    {
      kind: 'resource', id: 'books', title: 'Books', icon: 'book-outline', permission: 'library.books.read',
      list: { path: '/library-books', searchable: true, filters: [{ kind: 'text', name: 'category', label: 'Category' }, { kind: 'select', name: 'available', label: 'Availability', options: [{ value: 'true', label: 'Available now' }] }], row: { title: (r) => r?.title ?? 'Book', subtitle: (r) => (r?.authors ?? []).join(', '), meta: (r) => (typeof r?.copiesAvailable === 'number' ? `${r.copiesAvailable} of ${r.copiesTotal ?? '?'} available` : undefined), badge: (r) => badge(r?.status === 'archived' ? 'archived' : undefined) } },
      create: { path: '/library-books', permission: 'library.books.manage', form: { title: 'New book', toBody: bookToBody, fields: bookFields(true) } },
      detail: {
        path: (id) => `/library-books/${id}`, select: (d) => ({ ...(d?.book ?? d), copies: d?.copies ?? [] }), title: (d) => d?.title ?? 'Book', subtitle: (d) => (d?.authors ?? []).join(', '),
        sections: [
          { fields: [{ label: 'ISBN', value: (d) => d?.isbn }, { label: 'Publisher', value: (d) => d?.publisher }, { label: 'Category', value: (d) => d?.category }, { label: 'Language', value: (d) => d?.language }, { label: 'Shelf', value: (d) => d?.shelfLocation }, { label: 'Price', value: (d) => d?.priceMinor, format: 'money' }] },
          { title: 'Copies', fields: [{ label: 'Accession numbers', format: 'list', value: (d) => (d?.copies ?? []).map((c: any) => `${c?.accessionNumber} · ${humanize(c?.status ?? '')}`) }] },
        ],
        edit: { permission: 'library.books.manage', path: (d) => `/library-books/${idOf(d)}`, form: { title: 'Edit book', toBody: bookToBody, fields: bookFields(false), initial: (d) => ({ ...d, authors: (d?.authors ?? []).join(', ') }) } },
        actions: [
          { key: 'copies', label: 'Add copies', method: 'POST', path: (d) => `/library-books/${idOf(d)}/copies`, permission: 'library.books.manage', tone: 'secondary', form: { title: 'Add copies', fields: [{ kind: 'textarea', name: 'accessionNumbers', label: 'Accession numbers', required: true, help: 'Separate with commas or new lines' }], toBody: (b) => ({ accessionNumbers: splitList(String(b.accessionNumbers).replace(/\s+/g, ',')) }) } },
          { key: 'archive', label: 'Archive book', method: 'DELETE', path: (d) => `/library-books/${idOf(d)}`, permission: 'library.books.manage', tone: 'danger', confirm: 'Archive this book? It cannot be issued while archived.', after: 'back' },
        ] as ActionDef[],
      },
    },
    {
      kind: 'resource', id: 'loans', title: 'Loans', icon: 'swap-horizontal-outline', permission: 'library.loans.read',
      list: { path: '/library-loans', filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['issued', 'overdue', 'returned', 'lost']) }], row: { title: (r) => `${humanize(r?.borrowerType ?? 'Borrower')} loan`, subtitle: (r) => `Due ${formatDate(r?.dueAt)}`, meta: (r) => `Issued ${formatDate(r?.issuedAt)}${r?.renewals ? ` · renewed ${r.renewals}×` : ''}`, badge: (r) => badge(r?.status) } },
      create: { path: '/library-loans', permission: 'library.loans.issue', label: 'Issue', form: { title: 'Issue a book', fields: [
        { kind: 'text', name: 'accessionNumber', label: 'Accession number (on the book)', required: true, minLength: 2, maxLength: 30 },
        { kind: 'select', name: 'borrowerType', label: 'Borrower', required: true, default: 'student', options: [{ value: 'student', label: 'Student' }, { value: 'staff', label: 'Staff member' }] },
        { kind: 'lookup', name: 'studentId', label: 'Student (type 3+ letters)', required: true, source: borrowerSource('student'), showWhen: (v) => v.borrowerType !== 'staff' },
        { kind: 'lookup', name: 'staffId', label: 'Staff member (type 3+ letters)', required: true, source: borrowerSource('staff'), showWhen: (v) => v.borrowerType === 'staff' },
      ] } },
      detail: {
        path: (id) => `/library-loans/${id}`, select: (d) => d?.loan ?? d, title: (d) => `${humanize(d?.borrowerType ?? 'Borrower')} loan`, subtitle: (d) => `Due ${formatDate(d?.dueAt)}`, badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Issued', value: (d) => d?.issuedAt, format: 'date' }, { label: 'Due', value: (d) => d?.dueAt, format: 'date' }, { label: 'Returned', value: (d) => d?.returnedAt, format: 'date' }, { label: 'Renewals', value: (d) => d?.renewals }] }],
        actions: [
          { key: 'return', label: 'Return', method: 'POST', path: (d) => `/library-loans/${idOf(d)}/return`, permission: 'library.loans.return', when: (d) => ['issued', 'overdue'].includes(d?.status), form: { title: 'Return the book', toBody: returnToBody, fields: [
            { kind: 'select', name: 'condition', label: 'Condition', required: true, default: 'good', options: [{ value: 'good', label: 'Good' }, { value: 'damaged', label: 'Damaged' }] },
            { kind: 'money', name: 'damageFineMinor', label: 'Damage charge (₹, 0 if none)', required: true, default: 0, showWhen: (v) => v.condition === 'damaged' },
            { kind: 'text', name: 'note', label: 'Note', maxLength: 300 },
          ] } },
          { key: 'renew', label: 'Renew', method: 'POST', path: (d) => `/library-loans/${idOf(d)}/renew`, permission: 'library.loans.renew', tone: 'secondary', when: (d) => d?.status === 'issued', confirm: 'Renew this loan?' },
          { key: 'lost', label: 'Mark as lost', method: 'POST', path: (d) => `/library-loans/${idOf(d)}/lost`, permission: 'library.loans.return', tone: 'danger', when: (d) => ['issued', 'overdue'].includes(d?.status), form: { title: 'Mark as lost', submitLabel: 'Mark lost', fields: [{ kind: 'textarea', name: 'note', label: 'Note', required: true, minLength: 3, maxLength: 300 }] } },
        ] as ActionDef[],
      },
    },
    {
      kind: 'resource', id: 'fines', title: 'Fines', icon: 'cash-outline', permission: 'library.fines.read',
      list: { path: '/library-fines', filters: [{ kind: 'select', name: 'status', label: 'Status', options: opts(['pending', 'paid', 'waived']) }], row: { title: (r) => humanize(r?.reason ?? 'Fine'), subtitle: (r) => `${humanize(r?.borrowerType ?? '')}${r?.overdueDays ? ` · ${r.overdueDays} days late` : ''}`, amount: (r) => r?.amountMinor, badge: (r) => badge(r?.status) } },
      detail: { path: (id) => `/library-fines/${id}`, fromList: true, select: (d) => d?.fine ?? d, title: (d) => humanize(d?.reason ?? 'Fine'), subtitle: (d) => formatMoney(d?.amountMinor), badge: (d) => badge(d?.status),
        sections: [{ fields: [{ label: 'Paid', value: (d) => d?.paidAt, format: 'date' }, { label: 'Receipt note', value: (d) => d?.receiptNote }, { label: 'Waived because', value: (d) => d?.waiveReason }] }],
        actions: [
          { key: 'collect', label: 'Collect payment', method: 'POST', path: (d) => `/library-fines/${idOf(d)}/collect`, permission: 'library.fines.collect', when: (d) => d?.status === 'pending', form: { title: 'Collect fine', fields: [{ kind: 'text', name: 'receiptNote', label: 'Receipt note', maxLength: 100 }] } },
          { key: 'waive', label: 'Waive', method: 'POST', path: (d) => `/library-fines/${idOf(d)}/waive`, permission: 'library.fines.waive', tone: 'danger', when: (d) => d?.status === 'pending', form: { title: 'Waive fine', submitLabel: 'Waive', fields: [{ kind: 'textarea', name: 'reason', label: 'Reason', required: true, minLength: 5, maxLength: 300 }] } },
        ] as ActionDef[] },
    },
  ],
};
