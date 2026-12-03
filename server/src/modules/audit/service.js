import { AuditLog } from './model.js';
import { logger } from '../../config/logger.js';

const SENSITIVE_KEY = /pass(word)?|token|secret|otp|cvv|pin\b|authori[sz]ation|card|account.?number|aadhaar|pan\b|signature|hash|salt/i;
/**
 * Audit changes record WHAT changed, never secrets or large payloads: sensitive keys are masked, strings are shortened,
 * depth and size are bounded. Pure and exported for tests.
 */
export function sanitiseChanges(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 4) return '[truncated]';
  if (typeof value === 'string') return value.length > 300 ? `${value.slice(0, 300)}…` : value;
  if (typeof value !== 'object') return value;
  if (value instanceof Date) return value;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => sanitiseChanges(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value).slice(0, 60)) out[k] = SENSITIVE_KEY.test(k) ? '[redacted]' : sanitiseChanges(v, depth + 1);
  return out;
}
/** Records an audit event. Never throws: an audit failure is logged loudly but must not mask the business result. */
export async function recordAudit(ctx, { schoolId, actorId = null, action, resourceType, resourceId = null, result = 'success', reason = null, changes = null }) {
  try {
    await AuditLog.create({
      schoolId, actorId, action, resourceType, resourceId: resourceId ? String(resourceId) : null,
      result, reason, changes: sanitiseChanges(changes), requestId: ctx?.requestId ?? null, ip: ctx?.ip ?? null,
    });
  } catch (err) {
    logger.error({ err, action, requestId: ctx?.requestId }, 'AUDIT WRITE FAILED');
  }
}
