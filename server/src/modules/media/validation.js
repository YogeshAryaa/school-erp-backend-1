import { z } from 'zod';
import { objectId } from '../../shared/validation/common.js';

export const idParams = z.object({ id: objectId }).strict();
export const codeParams = z.object({ code: z.string().trim().toLowerCase().regex(/^[a-z0-9_-]{2,40}$/) }).strict();
export const captionBody = z.object({ caption: z.string().trim().max(200).optional() }).strict();
export const videoBody = z.object({ url: z.string().trim().max(300), title: z.string().trim().max(200).optional() }).strict();
