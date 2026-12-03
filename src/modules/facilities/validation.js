import { z } from 'zod';
import { dateOnly, objectId, listQueryShape, idParams } from '../../shared/validation/common.js';
import { WO_CATEGORIES } from './model.js';

const code = z.string().trim().regex(/^[A-Za-z0-9_./-]{2,30}$/, 'Letters, digits and - _ . / (2-30)');
const minor = z.number().int().min(0).max(1_000_000_000);
const note = z.string().trim().min(3).max(500);
export const assetBody = z.object({ assetCode: code, name: z.string().trim().min(2).max(100), category: z.string().trim().min(2).max(50), locationId: objectId.optional(), purchaseDate: dateOnly.optional(), purchaseCostMinor: minor.optional(), warrantyExpiry: dateOnly.optional(), assignedToStaffId: objectId.optional() }).strict();
export const assetUpdate = z.object({ name: z.string().trim().min(2).max(100).optional(), category: z.string().trim().min(2).max(50).optional(), locationId: objectId.nullable().optional(), warrantyExpiry: dateOnly.nullable().optional(), assignedToStaffId: objectId.nullable().optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const assetList = z.object({ ...listQueryShape, status: z.enum(['active', 'inRepair', 'retired', 'disposed']).optional(), category: z.string().max(50).optional(), locationId: objectId.optional(), warrantyDays: z.string().regex(/^\d{1,3}$/).optional() }).strict();
export const assetEnd = z.object({ reason: z.string().trim().min(5).max(300) }).strict();
export const orderBody = z.object({ assetId: objectId.optional(), locationId: objectId.optional(), title: z.string().trim().min(3).max(150), description: z.string().trim().max(2000).optional(), category: z.enum(WO_CATEGORIES).optional(), priority: z.enum(['low', 'normal', 'high']).optional() }).strict();
export const orderList = z.object({ ...listQueryShape, status: z.enum(['reported', 'triaged', 'assigned', 'inProgress', 'awaitingParts', 'completed', 'verified', 'cancelled']).optional(), priority: z.enum(['low', 'normal', 'high', 'critical']).optional(), category: z.enum(WO_CATEGORIES).optional(), assetId: objectId.optional(), overdue: z.enum(['true']).optional() }).strict();
export const triageBody = z.object({ priority: z.enum(['low', 'normal', 'high', 'critical']), safetyCritical: z.boolean().default(false), category: z.enum(WO_CATEGORIES).optional(), targetDate: dateOnly.optional() }).strict();
export const assignBody = z.object({ technicianStaffId: objectId, targetDate: dateOnly.optional() }).strict();
export const partsBody = z.object({ note }).strict();
export const completeBody = z.object({ completionNotes: z.string().trim().min(5).max(1000), costMinor: minor.optional(), materialsUsed: z.array(z.object({ itemId: objectId, quantity: z.number().int().min(1).max(100000) }).strict()).max(20).optional() }).strict()
  .refine((v) => !v.materialsUsed || new Set(v.materialsUsed.map((m) => m.itemId)).size === v.materialsUsed.length, 'List each item once');
export const verifyBody = z.discriminatedUnion('result', [z.object({ result: z.literal('pass'), notes: z.string().trim().max(500).optional() }).strict(), z.object({ result: z.literal('fail'), notes: note }).strict()]);
export const cancelBody = z.object({ reason: note }).strict();
export const itemBody = z.object({ itemCode: code, name: z.string().trim().min(2).max(100), category: z.string().trim().max(50).optional(), unit: z.string().trim().min(1).max(20), reorderLevel: z.number().int().min(0).max(1_000_000).optional() }).strict();
export const itemUpdate = z.object({ name: z.string().trim().min(2).max(100).optional(), category: z.string().trim().max(50).optional(), reorderLevel: z.number().int().min(0).max(1_000_000).optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const itemList = z.object({ ...listQueryShape, status: z.enum(['active', 'archived']).optional(), lowStock: z.enum(['true']).optional(), category: z.string().max(50).optional() }).strict();
export const txnBody = z.object({ itemId: objectId, transactionType: z.enum(['receive', 'issue', 'return', 'adjust_up', 'adjust_down', 'write_off']), quantity: z.number().int().min(1).max(1_000_000), unitCostMinor: minor.optional(), locationId: objectId.optional(), reason: z.string().trim().min(5).max(300).optional(),
  referenceType: z.enum(['work_order', 'canteen', 'department', 'other']).optional(), referenceId: objectId.optional(), eventKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/).optional() }).strict()
  .refine((v) => !['adjust_up', 'adjust_down', 'write_off'].includes(v.transactionType) || v.reason, 'A reason is required for adjustments and write-offs');
export const txnList = z.object({ ...listQueryShape, itemId: objectId.optional(), transactionType: z.string().max(20).optional(), from: dateOnly.optional(), to: dateOnly.optional() }).strict();
export const checkBody = z.object({ locationId: objectId.optional(), checkType: z.enum(['hygiene', 'temperature', 'stock', 'food_safety', 'cleanliness']), checklist: z.array(z.object({ item: z.string().trim().min(2).max(120), ok: z.boolean(), note: z.string().trim().max(200).optional() }).strict()).min(1).max(40), issues: z.string().trim().max(1000).optional() }).strict();
export const checkList = z.object({ ...listQueryShape, status: z.enum(['submitted', 'passed', 'failed', 'correctiveActionRequired', 'closed']).optional(), checkType: z.string().max(20).optional(), from: dateOnly.optional(), to: dateOnly.optional() }).strict();
export const reviewBody = z.object({ outcome: z.enum(['passed', 'failed', 'correctiveActionRequired']), note: z.string().trim().max(500).optional() }).strict().refine((v) => v.outcome === 'passed' || v.note, 'Explain what must be fixed');
export const closeBody = z.object({ note }).strict();
export const reportQuery = z.object({ from: dateOnly, to: dateOnly }).strict().refine((v) => v.to >= v.from, 'to must not be before from').refine((v) => (v.to - v.from) / 86400000 <= 366, 'Range cannot exceed one year');
export { idParams };
