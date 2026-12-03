import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams } from '../../shared/validation/common.js';
import { paise } from '../fees/validation.js';

const alloc = z.object({ invoiceId: objectId, amountPaise: paise }).strict();
export const OFFLINE_METHODS = ['cash', 'bank_transfer', 'cheque', 'upi_offline', 'card_offline', 'other'];
export const manualBody = z.object({ studentId: objectId, method: z.enum(OFFLINE_METHODS), amountPaise: paise, reference: z.string().trim().min(3).max(60).optional(), receivedOn: dateOnly.optional(), note: z.string().trim().max(300).optional(), allocations: z.array(alloc).max(20).optional() }).strict();
export const checkoutBody = z.object({ studentId: objectId, items: z.array(z.object({ invoiceId: objectId, amountPaise: paise.optional() }).strict()).min(1).max(20) }).strict();
export const allocateBody = z.object({ allocations: z.array(alloc).min(1).max(20) }).strict();
export const listQuery = z.object({ ...listQueryShape, studentId: objectId.optional(), status: z.enum(['created', 'pending', 'captured', 'failed', 'under_review']).optional(), method: z.enum([...OFFLINE_METHODS, 'online']).optional(), from: dateOnly.optional(), to: dateOnly.optional() }).strict();
export const refundBody = z.object({ amountPaise: paise, reason: z.string().trim().min(5).max(300) }).strict();
export const refundList = z.object({ ...listQueryShape, status: z.enum(['requested', 'approved', 'rejected', 'processing', 'processed', 'failed']).optional(), paymentId: objectId.optional(), studentId: objectId.optional() }).strict();
export const decisionBody = z.object({ note: z.string().trim().min(3).max(300).optional() }).strict();
export const processBody = z.object({ reference: z.string().trim().min(3).max(60).optional() }).strict();
export const providerParams = z.object({ provider: z.enum(['razorpay', 'mock']) }).strict();
export { idParams };
