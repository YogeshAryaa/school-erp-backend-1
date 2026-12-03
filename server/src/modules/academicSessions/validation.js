import { z } from 'zod';
import { dateOnly, listQueryShape, idParams } from '../../shared/validation/common.js';

const name = z.string().trim().min(3).max(40);
export const createBody = z.object({ name, startDate: dateOnly, endDate: dateOnly }).strict();
export const updateBody = z.object({ name: name.optional(), startDate: dateOnly.optional(), endDate: dateOnly.optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const listQuery = z.object({ ...listQueryShape, status: z.enum(['planned', 'active', 'closed', 'archived']).optional() }).strict();
export { idParams };
