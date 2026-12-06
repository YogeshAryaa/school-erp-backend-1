import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams } from '../../shared/validation/common.js';
import { installmentsValid } from './rules.js';

export const paise = z.number().int().min(1).max(1_000_000_000);
const code = z.string().trim().regex(/^[A-Za-z0-9_-]{2,20}$/, 'Letters, digits, - and _ (2-20)');
const catType = z.enum(['tuition', 'transport', 'examination', 'activity', 'other']);

export const categoryBody = z.object({ name: z.string().trim().min(2).max(60), code, type: catType.optional() }).strict();
export const categoryUpdate = z.object({ name: z.string().trim().min(2).max(60).optional(), type: catType.optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const categoryList = z.object({ ...listQueryShape, type: catType.optional(), status: z.enum(['active', 'archived']).optional() }).strict();

const installment = z.object({ label: z.string().trim().min(2).max(40), dueDate: dateOnly, percentBp: z.number().int().min(1).max(10000) }).strict();
const item = z.object({ categoryId: objectId, name: z.string().trim().min(2).max(80), amountPaise: paise }).strict();
const shape = { name: z.string().trim().min(2).max(80), items: z.array(item).min(1).max(20), installments: z.array(installment).min(1).max(12) };
const checkInstallments = (v) => !v.installments || (installmentsValid(v.installments) && v.installments.every((i, n, a) => n === 0 || a[n - 1].dueDate < i.dueDate));
export const structureBody = z.object({ academicSessionId: objectId, classId: objectId, ...shape }).strict().refine(checkInstallments, 'Installment shares must total 10000 bp (100%) with increasing due dates');
export const structureUpdate = z.object({ name: shape.name.optional(), items: shape.items.optional(), installments: shape.installments.optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field').refine(checkInstallments, 'Installment shares must total 10000 bp (100%) with increasing due dates');
export const structureList = z.object({ ...listQueryShape, academicSessionId: objectId.optional(), classId: objectId.optional(), status: z.enum(['draft', 'active', 'archived']).optional() }).strict();

export const assignBody = z.object({ feeStructureId: objectId, studentIds: z.array(objectId).min(1).max(500).optional(), sectionId: objectId.optional() }).strict().refine((v) => Boolean(v.studentIds) !== Boolean(v.sectionId), 'Provide exactly one of studentIds or sectionId');
export const assignList = z.object({ ...listQueryShape, feeStructureId: objectId.optional(), studentId: objectId.optional(), status: z.enum(['active', 'cancelled']).optional() }).strict();

export const concessionBody = z.discriminatedUnion('type', [
  z.object({ type: z.literal('percent'), studentId: objectId, academicSessionId: objectId, name: z.string().trim().min(2).max(80), percentBp: z.number().int().min(1).max(10000), categoryId: objectId.optional(), reason: z.string().trim().min(5).max(300) }).strict(),
  z.object({ type: z.literal('flat'), studentId: objectId, academicSessionId: objectId, name: z.string().trim().min(2).max(80), flatPaise: paise, categoryId: objectId.optional(), reason: z.string().trim().min(5).max(300) }).strict(),
]);
export const concessionList = z.object({ ...listQueryShape, studentId: objectId.optional(), academicSessionId: objectId.optional(), status: z.enum(['pending', 'approved', 'rejected', 'revoked']).optional() }).strict();
export const decisionBody = z.object({ note: z.string().trim().min(3).max(300).optional() }).strict();

export const generateBody = z.object({ feeStructureId: objectId, installmentIndex: z.number().int().min(0).max(11), issueDate: dateOnly.optional() }).strict();
export const invoiceList = z.object({ ...listQueryShape, studentId: objectId.optional(), academicSessionId: objectId.optional(), feeStructureId: objectId.optional(), state: z.enum(['issued', 'partially_paid', 'paid', 'overdue', 'void']).optional(), dueBefore: dateOnly.optional(), dueAfter: dateOnly.optional() }).strict();
export const voidBody = z.object({ reason: z.string().trim().min(5).max(300) }).strict();
export const adjustBody = z.object({ amountPaise: z.number().int().min(-1_000_000_000).max(1_000_000_000).refine((n) => n !== 0, 'Must not be zero'), reason: z.string().trim().min(5).max(300) }).strict();
export const reportRange = z.object({ academicSessionId: objectId.optional(), classId: objectId.optional(), from: dateOnly.optional(), to: dateOnly.optional(), method: z.enum(['cash', 'bank_transfer', 'cheque', 'upi_offline', 'card_offline', 'online', 'other']).optional() }).strict();
export { idParams };
