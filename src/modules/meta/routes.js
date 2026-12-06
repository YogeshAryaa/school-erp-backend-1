import { Router } from 'express';
import { ok } from '../../shared/utils/response.js';
import { env } from '../../config/env.js';
import { NAVIGATION_MODULES } from '../../shared/permissions/catalogue.js';

/**
 * Public, static, non-secret description of what this deployment can do, so the front end can show or hide things honestly
 * without guessing. The AI assistant is a visible placeholder only: nothing server-side backs it, and no AI endpoint exists.
 */
export const AI_ASSISTANT = Object.freeze({ visible: true, enabled: false, status: 'COMING SOON', label: 'COMING SOON', note: 'Placeholder only. There is no prompt box, send button or AI endpoint, and no answers are produced.' });
export const buildCapabilities = (e = env) => ({
  apiVersion: 'v1',
  aiAssistant: AI_ASSISTANT,
  integrations: {
    email: { provider: e.MAIL_PROVIDER, delivers: e.MAIL_PROVIDER !== 'log' },
    sms: { provider: e.SMS_PROVIDER, delivers: e.SMS_PROVIDER !== 'log' },
    payments: { provider: e.PAYMENT_PROVIDER, live: e.PAYMENT_PROVIDER !== 'mock' },
    mediaStorage: { provider: e.MEDIA_STORAGE },
    mfa: { available: false },
  },
  navigationModules: NAVIGATION_MODULES.map((m) => ({ key: m.key, path: m.path })),
  conventions: { moneyUnit: 'paise (integer)', dates: 'ISO 8601; date-only fields use YYYY-MM-DD', idempotency: 'Send an Idempotency-Key header on payment and other money-moving POSTs', pagination: { query: ['page', 'limit', 'sort', 'q'], meta: ['page', 'limit', 'total', 'totalPages'] }, errors: 'See docs/FRONTEND_INTEGRATION.md' },
});
export const metaRouter = Router();
metaRouter.get('/capabilities', (req, res) => ok(res, buildCapabilities()));
