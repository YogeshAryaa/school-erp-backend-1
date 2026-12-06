import { z } from 'zod';
import { objectId, listQueryShape, idParams } from '../../shared/validation/common.js';

const minor = z.number().int().min(0).max(10_000_000);
export const bookBody = z.object({ title: z.string().trim().min(1).max(200), authors: z.array(z.string().trim().min(1).max(100)).max(10).optional(), isbn: z.string().trim().regex(/^[0-9Xx-]{10,17}$/, 'Invalid ISBN').optional(), publisher: z.string().trim().max(100).optional(), category: z.string().trim().max(50).optional(),
  language: z.string().trim().max(30).optional(), shelfLocation: z.string().trim().max(50).optional(), priceMinor: minor.optional(), copies: z.array(z.string().trim().regex(/^[A-Za-z0-9_./-]{2,30}$/, 'Accession number: letters, digits and - _ . /')).max(50).optional() }).strict();
export const bookUpdate = z.object({ title: z.string().trim().min(1).max(200).optional(), authors: z.array(z.string().trim().min(1).max(100)).max(10).optional(), publisher: z.string().trim().max(100).optional(), category: z.string().trim().max(50).optional(), language: z.string().trim().max(30).optional(), shelfLocation: z.string().trim().max(50).optional(), priceMinor: minor.optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const bookList = z.object({ ...listQueryShape, category: z.string().max(50).optional(), available: z.enum(['true']).optional() }).strict();
export const copiesBody = z.object({ accessionNumbers: z.array(z.string().trim().regex(/^[A-Za-z0-9_./-]{2,30}$/)).min(1).max(50) }).strict();
export const copyStatusBody = z.object({ status: z.enum(['damaged', 'withdrawn', 'available']), reason: z.string().trim().min(5).max(300) }).strict();
export const copyParams = z.object({ id: objectId, copyId: objectId }).strict();
export const issueBody = z.object({ accessionNumber: z.string().trim().min(2).max(30), borrowerType: z.enum(['student', 'staff']), studentId: objectId.optional(), staffId: objectId.optional() }).strict()
  .refine((v) => (v.borrowerType === 'student' ? v.studentId && !v.staffId : v.staffId && !v.studentId), 'Name the borrower that matches the borrower type');
export const loanList = z.object({ ...listQueryShape, status: z.enum(['issued', 'overdue', 'returned', 'lost']).optional(), studentId: objectId.optional(), staffId: objectId.optional(), bookId: objectId.optional() }).strict();
export const returnBody = z.object({ condition: z.enum(['good', 'damaged']).default('good'), damageFineMinor: minor.optional(), note: z.string().trim().max(300).optional() }).strict().refine((v) => v.condition === 'good' || v.damageFineMinor !== undefined, 'State the damage charge (0 if none)');
export const lostBody = z.object({ note: z.string().trim().min(3).max(300) }).strict();
export const fineList = z.object({ ...listQueryShape, status: z.enum(['pending', 'paid', 'waived']).optional(), studentId: objectId.optional(), staffId: objectId.optional() }).strict();
export const collectBody = z.object({ receiptNote: z.string().trim().max(100).optional() }).strict();
export const waiveBody = z.object({ reason: z.string().trim().min(5).max(300) }).strict();
export const borrowerSearch = z.object({ q: z.string().trim().min(3).max(60), type: z.enum(['student', 'staff']).default('student') }).strict();
export { idParams };
