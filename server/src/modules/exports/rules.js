/** What each export contains and which rights it needs: the export right AND school-wide read access to the data itself. */
export const EXPORT_TYPES = {
  students: { permission: 'students.read', headers: ['Admission number', 'Name', 'Class', 'Section', 'Gender', 'Status'] },
  staff_directory: { permission: 'staff.read', headers: ['Employee code', 'Name', 'Department', 'Job role', 'Employment type', 'Status', 'Joining date'] },
  visitor_log: { permission: 'security.visitors.history', headers: ['Pass number', 'Visitor', 'Organisation', 'Purpose', 'Expected on', 'Checked in', 'Checked out', 'Status'] },
  library_loans: { permission: 'library.loans.read', headers: ['Accession', 'Borrower type', 'Issued', 'Due', 'Returned', 'Status'] },
  inventory_items: { permission: 'inventory.items.read', headers: ['Item code', 'Name', 'Category', 'Unit', 'Stock', 'Reorder level'] },
  audit_logs: { permission: 'audit_logs.read', headers: ['Time', 'Action', 'Resource', 'Resource id', 'Result', 'Actor'] },
};
export const MAX_EXPORT_ROWS = 20000;
/** PDF pages are heavy, so PDF tables are capped lower; CSV and Excel can carry the full amount. */
export const MAX_PDF_ROWS = 5000;
export const EXPORT_FORMATS = { csv: { ext: 'csv', type: 'text/csv; charset=utf-8' }, xlsx: { ext: 'xlsx', type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }, pdf: { ext: 'pdf', type: 'application/pdf' } };
export const EXPORT_LABELS = { students: 'Students', staff_directory: 'Staff directory', visitor_log: 'Visitor log', library_loans: 'Library loans', inventory_items: 'Inventory items', audit_logs: 'Audit log' };
export const EXPORT_TTL_DAYS = 7;
export const LINK_TTL_SECONDS = 300;
/** An export is never made for someone who only has access to part of the data: that would widen their view. */
export const schoolWide = (grants, code) => grants.some((g) => g.code === code && g.scope?.type === 'school');
