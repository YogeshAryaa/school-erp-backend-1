import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as inv from './inventory.service.js';
import * as as from './asset.service.js';
import * as wo from './workorder.service.js';
import * as cn from './canteen.service.js';
import * as val from './validation.js';

const id = { params: val.idParams };
export const assetsRouter = Router();
const a = assetsRouter;
a.get('/', ...guard('assets.read'), v({ query: val.assetList }), handler(({ schoolId, query }) => as.listAssets(schoolId, query)));
a.post('/', ...guard('assets.create'), v({ body: val.assetBody }), handler(({ schoolId, actorId, body, ctx }) => as.createAsset(schoolId, actorId, body, ctx), { status: 201 }));
a.get('/:id', ...guard('assets.read'), v(id), handler(({ schoolId, params }) => as.getAsset(schoolId, params.id)));
a.patch('/:id', ...guard('assets.update'), v({ ...id, body: val.assetUpdate }), handler(({ schoolId, actorId, params, body, ctx }) => as.updateAsset(schoolId, actorId, params.id, body, ctx)));
a.post('/:id/retire', ...guard('assets.update'), v({ ...id, body: val.assetEnd }), handler(({ schoolId, actorId, params, body, ctx }) => as.endAsset(schoolId, actorId, params.id, { ...body, status: 'retired' }, ctx)));
a.post('/:id/dispose', ...guard('assets.dispose'), v({ ...id, body: val.assetEnd }), handler(({ schoolId, actorId, params, body, ctx }) => as.endAsset(schoolId, actorId, params.id, { ...body, status: 'disposed' }, ctx)));

export const ordersRouter = Router();
const o = ordersRouter;
o.get('/', ...guard('maintenance.work_orders.read'), v({ query: val.orderList }), handler(({ schoolId, grants, query }) => wo.listOrders(schoolId, grants, query)));
o.post('/', ...guard('maintenance.work_orders.create'), v({ body: val.orderBody }), handler(({ schoolId, actorId, body, ctx }) => wo.reportOrder(schoolId, actorId, body, ctx), { status: 201 }));
o.get('/:id', ...guard('maintenance.work_orders.read'), v(id), handler(({ schoolId, grants, params }) => wo.getOrder(schoolId, grants, params.id)));
o.post('/:id/triage', ...guard('maintenance.work_orders.triage'), v({ ...id, body: val.triageBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => wo.triageOrder(schoolId, grants, actorId, params.id, body, ctx)));
o.post('/:id/assign', ...guard('maintenance.work_orders.assign'), v({ ...id, body: val.assignBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => wo.assignOrder(schoolId, grants, actorId, params.id, body, ctx)));
o.post('/:id/start', ...guard('maintenance.work_orders.complete'), v(id), handler(({ schoolId, grants, actorId, params, ctx }) => wo.startOrder(schoolId, grants, actorId, params.id, ctx)));
o.post('/:id/awaiting-parts', ...guard('maintenance.work_orders.complete'), v({ ...id, body: val.partsBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => wo.awaitParts(schoolId, grants, actorId, params.id, body, ctx)));
o.post('/:id/complete', ...guard('maintenance.work_orders.complete'), v({ ...id, body: val.completeBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => wo.completeOrder(schoolId, grants, actorId, params.id, body, ctx)));
o.post('/:id/verify', ...guard('maintenance.work_orders.verify'), v({ ...id, body: val.verifyBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => wo.verifyOrder(schoolId, grants, actorId, params.id, body, ctx)));
o.post('/:id/cancel', ...guard('maintenance.work_orders.cancel'), v({ ...id, body: val.cancelBody }), handler(({ schoolId, grants, actorId, params, body, ctx }) => wo.cancelOrder(schoolId, grants, actorId, params.id, body, ctx)));

export const itemsRouter = Router();
const i = itemsRouter;
i.get('/', ...guard('inventory.items.read'), v({ query: val.itemList }), handler(({ schoolId, query }) => inv.listItems(schoolId, query)));
i.post('/', ...guard('inventory.items.create'), v({ body: val.itemBody }), handler(({ schoolId, actorId, body, ctx }) => inv.createItem(schoolId, actorId, body, ctx), { status: 201 }));
i.patch('/:id', ...guard('inventory.items.update'), v({ ...id, body: val.itemUpdate }), handler(({ schoolId, actorId, params, body, ctx }) => inv.updateItem(schoolId, actorId, params.id, body, ctx)));
i.delete('/:id', ...guard('inventory.items.update'), v(id), handler(({ schoolId, actorId, params, ctx }) => inv.archiveItem(schoolId, actorId, params.id, ctx)));

export const transactionsRouter = Router();
transactionsRouter.get('/', ...guard('inventory.transactions.read'), v({ query: val.txnList }), handler(({ schoolId, query }) => inv.listTransactions(schoolId, query)));
transactionsRouter.post('/', ...guard('inventory.transactions.create'), v({ body: val.txnBody }), handler(({ schoolId, actorId, access, body, ctx }) => inv.postTransaction(schoolId, actorId, body, ctx, access), { status: 201 }));

export const canteenRouter = Router();
const c = canteenRouter;
c.get('/', ...guard('canteen.checks.read'), v({ query: val.checkList }), handler(({ schoolId, query }) => cn.listChecks(schoolId, query)));
c.post('/', ...guard('canteen.checks.create'), v({ body: val.checkBody }), handler(({ schoolId, actorId, body, ctx }) => cn.submitCheck(schoolId, actorId, body, ctx), { status: 201 }));
c.post('/:id/review', ...guard('canteen.checks.review'), v({ ...id, body: val.reviewBody }), handler(({ schoolId, actorId, params, body, ctx }) => cn.reviewCheck(schoolId, actorId, params.id, body, ctx)));
c.post('/:id/close', ...guard('canteen.checks.review'), v({ ...id, body: val.closeBody }), handler(({ schoolId, actorId, params, body, ctx }) => cn.closeCheck(schoolId, actorId, params.id, body, ctx)));

export const facilitiesReportsRouter = Router();
facilitiesReportsRouter.get('/summary', ...guard('maintenance.work_orders.read', 'inventory.items.read', 'assets.read'), v({ query: val.reportQuery }), handler(({ schoolId, query }) => cn.facilitiesSummary(schoolId, query)));
