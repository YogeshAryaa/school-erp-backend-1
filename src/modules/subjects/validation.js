import { z } from 'zod';
import { listQueryShape, idParams } from '../../shared/validation/common.js';

const category = z.enum(['core', 'language', 'elective', 'co_scholastic', 'activity']);
const code = z.string().trim().regex(/^[A-Za-z0-9_-]{2,20}$/, 'Letters, digits, - and _ (2-20)');
export const createBody = z.object({ code, name: z.string().trim().min(1).max(80), category: category.optional() }).strict();
export const updateBody = z.object({ name: z.string().trim().min(1).max(80).optional(), category: category.optional() }).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
export const listQuery = z.object({ ...listQueryShape, category: category.optional(), status: z.enum(['active', 'archived']).optional() }).strict();
export { idParams };
