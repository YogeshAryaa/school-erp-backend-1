import { Router } from 'express';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { ok } from '../../shared/utils/response.js';
import { auditContext } from '../../middleware/requestContext.js';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import { schoolToday } from '../../shared/utils/dates.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { upload } from '../documents/routes.js';
import * as s from './service.js';
import * as val from './validation.js';

const id = { params: val.idParams };
const has = (grants, code) => grants.some((g) => g.code === code);
// `grants` holds only the permissions the guard matched, so every code a service decision depends on is listed in the guard.
const codes = (grants) => s.codesOf(grants);
const fileRoute = (router, path, perm, readPerm, add, list) => {
  router.get(path, ...guard(readPerm), v(id), handler(({ schoolId, params }) => list(schoolId, params.id)));
  router.post(path, ...guard(perm), upload.single('file'), v({ ...id, body: val.fileBody }),
    asyncHandler(async (req, res) => { const { data } = await add(req.schoolId, req.auth.userId, req.params.id, req.file, req.body.category, auditContext(req)); return ok(res, data, { status: 201 }); }));
};

// ====================================================================== vendors
export const vendorsRouter = Router();
const vr = vendorsRouter;
const vendorRead = ['procurement.vendors.read', 'procurement.orders.create', 'procurement.invoices.create'];
vr.get('/', ...guard(...vendorRead), v({ query: val.vendorList }), handler(({ schoolId, query }) => s.listVendors(schoolId, query)));
vr.post('/', ...guard('procurement.vendors.manage'), v({ body: val.vendorBody }), handler(({ schoolId, actorId, body, ctx }) => s.createVendor(schoolId, actorId, body, ctx), { status: 201 }));
vr.get('/:id', ...guard('procurement.vendors.read', 'procurement.vendors.read_bank'), v(id), handler(({ schoolId, actorId, grants, params, ctx }) => s.getVendor(schoolId, actorId, has(grants, 'procurement.vendors.read_bank'), params.id, ctx)));
vr.patch('/:id', ...guard('procurement.vendors.manage'), v({ ...id, body: val.vendorPatch }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateVendor(schoolId, actorId, params.id, body, ctx)));
vr.post('/:id/status', ...guard('procurement.vendors.manage'), v({ ...id, body: val.statusBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.setVendorStatus(schoolId, actorId, params.id, body, ctx)));
fileRoute(vr, '/:id/documents', 'procurement.vendors.manage', 'procurement.vendors.read', s.addVendorDocument, s.listVendorDocuments);

// ====================================================================== purchase requisitions
export const requisitionsRouter = Router();
const rr = requisitionsRouter;
const reqSee = ['procurement.requisitions.read', 'procurement.requisitions.create', 'procurement.approvals.level1', 'procurement.approvals.level2', 'procurement.approvals.level3', 'procurement.orders.create'];
const approvals = ['procurement.approvals.level1', 'procurement.approvals.level2', 'procurement.approvals.level3'];
rr.get('/', ...guard(...reqSee), v({ query: val.requisitionList }), handler(({ schoolId, actorId, grants, query }) => s.listRequisitions(schoolId, actorId, codes(grants), query)));
rr.post('/', ...guard('procurement.requisitions.create'), v({ body: val.requisitionBody }), handler(({ schoolId, actorId, body, ctx }) => s.createRequisition(schoolId, actorId, body, ctx), { status: 201 }));
rr.get('/:id', ...guard(...reqSee), v(id), handler(({ schoolId, actorId, grants, params }) => s.getRequisition(schoolId, actorId, codes(grants), params.id)));
rr.patch('/:id', ...guard('procurement.requisitions.create'), v({ ...id, body: val.requisitionPatch }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateRequisition(schoolId, actorId, params.id, body, ctx)));
rr.post('/:id/submit', ...guard('procurement.requisitions.create'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.submitRequisition(schoolId, actorId, params.id, ctx)));
rr.post('/:id/cancel', ...guard('procurement.requisitions.create', 'procurement.orders.cancel'), v(id), handler(({ schoolId, actorId, grants, params, ctx }) => s.cancelRequisition(schoolId, actorId, codes(grants), params.id, ctx)));
rr.post('/:id/approve', ...guard(...approvals), v({ ...id, body: val.commentBody }), handler(({ schoolId, actorId, grants, params, body, ctx }) => s.approveRequisition(schoolId, actorId, codes(grants), params.id, body, ctx)));
rr.post('/:id/return', ...guard(...approvals), v({ ...id, body: val.returnBody }), handler(({ schoolId, actorId, grants, params, body, ctx }) => s.returnRequisition(schoolId, actorId, codes(grants), params.id, body, ctx)));
rr.post('/:id/reject', ...guard(...approvals), v({ ...id, body: val.rejectBody }), handler(({ schoolId, actorId, grants, params, body, ctx }) => s.rejectRequisition(schoolId, actorId, codes(grants), params.id, body, ctx)));

// ====================================================================== purchase orders
export const ordersRouter = Router();
const or = ordersRouter;
const poRead = ['procurement.orders.read', 'procurement.orders.create', 'procurement.receipts.create', 'procurement.invoices.create'];
or.get('/', ...guard(...poRead), v({ query: val.orderList }), handler(({ schoolId, query }) => s.listOrders(schoolId, query)));
or.post('/', ...guard('procurement.orders.create'), v({ body: val.orderBody }), handler(({ schoolId, actorId, body, ctx }) => s.createOrder(schoolId, actorId, body, ctx), { status: 201 }));
or.get('/:id', ...guard(...poRead), v(id), handler(({ schoolId, params }) => s.getOrder(schoolId, params.id)));
or.post('/:id/issue', ...guard('procurement.orders.issue'), v({ ...id, body: val.issueBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.issueOrder(schoolId, actorId, params.id, body, ctx)));
or.post('/:id/cancel', ...guard('procurement.orders.cancel'), v({ ...id, body: val.cancelBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.cancelOrder(schoolId, actorId, params.id, body, ctx)));
or.post('/:id/close', ...guard('procurement.orders.issue'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.closeOrder(schoolId, actorId, params.id, ctx)));

// ====================================================================== goods receipts
export const receiptsRouter = Router();
const gr = receiptsRouter;
const grnRead = ['procurement.receipts.read', 'procurement.receipts.create', 'procurement.orders.read', 'procurement.invoices.create'];
gr.get('/', ...guard(...grnRead), v({ query: val.grnList }), handler(({ schoolId, query }) => s.listReceipts(schoolId, query)));
gr.post('/', ...guard('procurement.receipts.create'), v({ body: val.grnBody }), handler(({ schoolId, actorId, body, ctx }) => s.createReceipt(schoolId, actorId, body, ctx), { status: 201 }));
gr.get('/:id', ...guard(...grnRead), v(id), handler(({ schoolId, params }) => s.getReceipt(schoolId, params.id)));
gr.post('/:id/retry-effects', ...guard('procurement.receipts.create'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.retryReceiptEffects(schoolId, actorId, params.id, ctx)));

// ====================================================================== vendor invoices (three-way match)
export const invoicesRouter = Router();
const ir = invoicesRouter;
const invRead = ['procurement.invoices.read', 'procurement.invoices.create', 'procurement.invoices.approve', 'procurement.invoices.pay'];
ir.get('/', ...guard(...invRead), v({ query: val.invoiceList }), handler(async ({ schoolId, query }) => s.listInvoices(schoolId, query, query.overdue ? await schoolToday(await getSchoolTimezone(schoolId)) : undefined)));
ir.post('/', ...guard('procurement.invoices.create'), v({ body: val.invoiceBody }), handler(({ schoolId, actorId, body, ctx }) => s.createInvoice(schoolId, actorId, body, ctx), { status: 201 }));
ir.get('/:id', ...guard(...invRead), v(id), handler(({ schoolId, params }) => s.getInvoice(schoolId, params.id)));
ir.post('/:id/rematch', ...guard('procurement.invoices.create', 'procurement.invoices.approve'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.rematchInvoice(schoolId, actorId, params.id, ctx)));
ir.post('/:id/approve', ...guard('procurement.invoices.approve', 'procurement.invoices.override_match'), v({ ...id, body: val.approveInvoiceBody }), handler(({ schoolId, actorId, grants, params, body, ctx }) => s.approveInvoice(schoolId, actorId, codes(grants), params.id, body, ctx)));
ir.post('/:id/reject', ...guard('procurement.invoices.approve', 'procurement.invoices.override_match'), v({ ...id, body: val.cancelBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.rejectInvoice(schoolId, actorId, params.id, body, ctx)));
ir.post('/:id/pay', ...guard('procurement.invoices.pay'), v({ ...id, body: val.payBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.payInvoice(schoolId, actorId, params.id, body, ctx)));
fileRoute(ir, '/:id/documents', 'procurement.invoices.create', 'procurement.invoices.read', s.addInvoiceDocument, s.listInvoiceDocuments);

// ====================================================================== settings, dashboard, asset depreciation
export const procurementRouter = Router();
const pr = procurementRouter;
pr.get('/settings', ...guard('procurement.settings.read', 'procurement.requisitions.create', 'procurement.orders.create'), handler(({ schoolId }) => s.getSettings(schoolId)));
pr.put('/settings', ...guard('procurement.settings.manage'), v({ body: val.settingsBody }), handler(({ schoolId, actorId, body, ctx }) => s.updateSettings(schoolId, actorId, body, ctx)));
pr.get('/summary', ...guard('procurement.orders.read', 'procurement.invoices.read', 'procurement.approvals.level1', 'procurement.approvals.level2', 'procurement.approvals.level3'), handler(({ schoolId }) => s.summary(schoolId)));
pr.get('/asset-depreciation', ...guard('accounting.reports.read', 'procurement.orders.read'), v({ query: val.depreciationQuery }), handler(({ schoolId, query }) => s.assetDepreciation(schoolId, query)));
