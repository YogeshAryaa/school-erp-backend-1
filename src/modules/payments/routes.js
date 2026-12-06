import { Router } from 'express';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { ok } from '../../shared/utils/response.js';
import { auditContext } from '../../middleware/requestContext.js';
import { createLimiter } from '../../middleware/rateLimiter.js';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import { requireIdempotencyKey } from '../../shared/database/idempotency.js';
import * as s from './service.js';
import { handleWebhook } from './webhook.service.js';
import * as val from './validation.js';

const id = { params: val.idParams };

export const paymentsRouter = Router();
const p = paymentsRouter;
p.get('/', ...guard('payments.read'), v({ query: val.listQuery }), handler(({ schoolId, grants, query }) => s.listPayments(schoolId, grants, query)));
p.post('/manual', ...guard('payments.record_manual'), v({ body: val.manualBody }), handler(({ schoolId, grants, actorId, body, headers, ctx }) => s.recordManualPayment(schoolId, grants, actorId, body, requireIdempotencyKey(headers), ctx), { status: 201 }));
p.post('/checkout', ...guard('payments.checkout'), v({ body: val.checkoutBody }), handler(({ schoolId, grants, actorId, body, headers, ctx }) => s.createCheckout(schoolId, grants, actorId, body, requireIdempotencyKey(headers), ctx), { status: 201 }));
p.get('/:id', ...guard('payments.read'), v(id), handler(({ schoolId, grants, params }) => s.getPayment(schoolId, grants, params.id)));
p.post('/:id/allocate', ...guard('payments.record_manual'), v({ ...id, body: val.allocateBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.allocatePayment(schoolId, grants, actorId, params.id, body, ctx)));
p.get('/:id/receipt', ...guard('payments.read'), v(id), handler(({ schoolId, grants, params }) => s.receipt(schoolId, grants, params.id)));
p.post('/:id/refund-requests', ...guard('refunds.request'), v({ ...id, body: val.refundBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => s.requestRefund(schoolId, grants, actorId, params.id, body, ctx), { status: 201 }));

export const refundsRouter = Router();
const r = refundsRouter;
r.get('/', ...guard('refunds.request', 'refunds.approve', 'refunds.process'), v({ query: val.refundList }), handler(({ schoolId, grants, query }) => s.listRefunds(schoolId, grants, query)));
r.post('/:id/approve', ...guard('refunds.approve'), v({ ...id, body: val.decisionBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.decideRefund(schoolId, actorId, params.id, 'approve', body.note, ctx)));
r.post('/:id/reject', ...guard('refunds.approve'), v({ ...id, body: val.decisionBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.decideRefund(schoolId, actorId, params.id, 'reject', body.note, ctx)));
r.post('/:id/process', ...guard('refunds.process'), v({ ...id, body: val.processBody }), handler(({ schoolId, actorId, params, body, headers, ctx }) => s.processRefund(schoolId, actorId, params.id, body, requireIdempotencyKey(headers), ctx)));

/** Unauthenticated by design: the HMAC signature over the raw body is the credential. No client-side "payment succeeded" call exists. */
export const webhooksRouter = Router();
webhooksRouter.post('/:provider', createLimiter({ windowMs: 60_000, max: 600 }), v({ params: val.providerParams }), asyncHandler(async (req, res) =>
  ok(res, await handleWebhook(req.params.provider, req.rawBody, req.headers, auditContext(req)))));
