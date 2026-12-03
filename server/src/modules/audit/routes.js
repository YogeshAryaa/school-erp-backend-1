import { Router } from 'express';
import { z } from 'zod';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import { dateOnly, objectId, listQueryShape } from '../../shared/validation/common.js';
import { listScoped } from '../../shared/database/scoped.js';
import { recordAudit } from './service.js';
import { AuditLog } from './model.js';

const query = z.object({ ...listQueryShape, actorId: objectId.optional(), action: z.string().max(80).optional(), resourceType: z.string().max(50).optional(), resourceId: z.string().max(40).optional(), result: z.string().max(20).optional(), from: dateOnly.optional(), to: dateOnly.optional() }).strict();
/** Read-only: there is no route and no model hook that can change or delete an audit entry. Reading the log is itself audited. */
export const auditRouter = Router();
auditRouter.get('/', ...guard('audit_logs.read'), v({ query }), handler(async ({ schoolId, actorId, query: q, ctx }) => {
  const extra = { ...((q.from || q.to) && { createdAt: { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: new Date(q.to.getTime() + 86399999) }) } }) };
  const { items, meta } = await listScoped(AuditLog, schoolId, q, { filterFields: ['actorId', 'action', 'resourceType', 'resourceId', 'result'], sortFields: ['createdAt'], defaultSort: '-createdAt', extra });
  await recordAudit(ctx, { schoolId, actorId, action: 'audit_logs.read', resourceType: 'audit_log', changes: { filters: { action: q.action, resourceType: q.resourceType, from: q.from, to: q.to }, count: items.length } });
  return { data: { entries: items }, meta };
}));
