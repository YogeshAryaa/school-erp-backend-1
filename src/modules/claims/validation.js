import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams } from '../../shared/validation/common.js';

const amount = z.number().int().min(1).max(100_000_000_00);
const reason = z.string().trim().min(5).max(500);
export const reimbursementBody = z.object({ expenseDate: dateOnly, amountMinor: amount, category: z.string().trim().min(2).max(40), reason }).strict();
export const expenseBody = z.object({ expenseDate: dateOnly, amountMinor: amount, category: z.string().trim().min(2).max(40), vendorName: z.string().trim().max(100).optional(), description: reason, paymentMode: z.enum(['cash', 'bank', 'upi', 'cheque']).optional() }).strict();
export const claimList = z.object({ ...listQueryShape, status: z.enum(['submitted', 'approved', 'rejected', 'paid', 'cancelled']).optional(), category: z.string().max(40).optional(), staffId: objectId.optional(), from: dateOnly.optional(), to: dateOnly.optional() }).strict();
export const rejectBody = z.object({ reason }).strict();
export const paidBody = z.object({ paymentReference: z.string().trim().min(3).max(60), paymentMode: z.enum(['cash', 'bank', 'upi', 'cheque']).optional() }).strict();
export { idParams };
