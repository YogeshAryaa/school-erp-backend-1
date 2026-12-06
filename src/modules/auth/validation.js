import { z } from 'zod';
import { passwordRule, language } from '../../shared/validation/common.js';

const plain = (max) => z.string().trim().min(1).max(max); // strings only: blocks {"$ne":null} operator injection

export const loginBody = z.object({
  identifier: plain(254),
  password: z.string().min(1).max(200),
  schoolCode: plain(40).optional(),
}).strict();

export const forgotBody = z.object({ identifier: plain(254), schoolCode: plain(40).optional() }).strict();
export const resetBody = z.object({ token: plain(200), newPassword: passwordRule }).strict();
export const changePasswordBody = z.object({ currentPassword: z.string().min(1).max(200), newPassword: passwordRule }).strict();
export const updateMeBody = z.object({
  name: plain(120).optional(),
  preferredLanguage: language.optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');
