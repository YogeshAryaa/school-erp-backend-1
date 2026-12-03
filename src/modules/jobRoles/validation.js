import { z } from 'zod';
import { listQueryShape, idParams } from '../../shared/validation/common.js';
import { JOB_CATEGORIES } from './model.js';

const code = z.string().trim().regex(/^[A-Za-z0-9_-]{2,30}$/, 'Letters, digits, - and _ (2-30)');
const category = z.enum(JOB_CATEGORIES);
export const createBody = z.object({ name: z.string().trim().min(2).max(80), code, category, canTeach: z.boolean().optional() }).strict();
export const updateBody = z.object({ name: z.string().trim().min(2).max(80).optional(), category: category.optional(), canTeach: z.boolean().optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const listQuery = z.object({ ...listQueryShape, category: category.optional(), status: z.enum(['active', 'archived']).optional() }).strict();
export { idParams };
