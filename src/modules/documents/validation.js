import { z } from 'zod';
import { objectId, idParams } from '../../shared/validation/common.js';

const category = z.string().trim().regex(/^[a-z0-9_]{2,40}$/, 'Lowercase letters, digits and _');
export const uploadBody = z.object({ ownerType: z.enum(['student', 'admission']), ownerId: objectId, category }).strict();
export const ownerUploadBody = z.object({ category }).strict(); // owner comes from the URL
export const listQuery = z.object({ ownerType: z.enum(['student', 'admission']), ownerId: objectId }).strict();
export const rejectBody = z.object({ reason: z.string().trim().min(3).max(300) }).strict();
export const tokenParams = z.object({ token: z.string().min(10).max(400) }).strict();
export { idParams };
