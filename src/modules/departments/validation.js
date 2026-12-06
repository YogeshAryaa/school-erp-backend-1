import { z } from 'zod';
import { listQueryShape, idParams, objectId } from '../../shared/validation/common.js';

const code = z.string().trim().regex(/^[A-Za-z0-9_-]{2,20}$/, 'Letters, digits, - and _ (2-20)');
export const createBody = z.object({ name: z.string().trim().min(2).max(80), code, headStaffId: objectId.nullable().optional() }).strict();
export const updateBody = z.object({ name: z.string().trim().min(2).max(80).optional(), headStaffId: objectId.nullable().optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const listQuery = z.object({ ...listQueryShape, status: z.enum(['active', 'archived']).optional() }).strict();
export { idParams };
