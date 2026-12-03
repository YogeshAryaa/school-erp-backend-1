import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as set from './setup.service.js';
import * as inv from './invoice.service.js';
import * as rep from './reports.service.js';
import * as val from './validation.js';
import { getFeeStudent, feeScope, scopeFilter } from './access.js';
import { buildFeeAccount } from './account.js';

const id = { params: val.idParams };

export const categoriesRouter = Router();
categoriesRouter.get('/', ...guard('fees.categories.read'), v({ query: val.categoryList }), handler(({ schoolId, query }) => set.listCategories(schoolId, query)));
categoriesRouter.post('/', ...guard('fees.categories.manage'), v({ body: val.categoryBody }), handler(({ schoolId, actorId, body, ctx }) => set.createCategory(schoolId, actorId, body, ctx), { status: 201 }));
categoriesRouter.patch('/:id', ...guard('fees.categories.manage'), v({ ...id, body: val.categoryUpdate }), handler(({ schoolId, actorId, params, body, ctx }) => set.updateCategory(schoolId, actorId, params.id, body, ctx)));
categoriesRouter.delete('/:id', ...guard('fees.categories.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => set.archiveCategory(schoolId, actorId, params.id, ctx)));

export const structuresRouter = Router();
const st = structuresRouter;
st.get('/', ...guard('fees.structures.read'), v({ query: val.structureList }), handler(({ schoolId, query }) => set.listStructures(schoolId, query)));
st.post('/', ...guard('fees.structures.manage'), v({ body: val.structureBody }), handler(({ schoolId, actorId, body, ctx }) => set.createStructure(schoolId, actorId, body, ctx), { status: 201 }));
st.get('/:id', ...guard('fees.structures.read'), v(id), handler(({ schoolId, params }) => set.getStructure(schoolId, params.id)));
st.patch('/:id', ...guard('fees.structures.manage'), v({ ...id, body: val.structureUpdate }), handler(({ schoolId, actorId, params, body, ctx }) => set.updateStructure(schoolId, actorId, params.id, body, ctx)));
st.post('/:id/activate', ...guard('fees.structures.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => set.activateStructure(schoolId, actorId, params.id, ctx)));
st.post('/:id/archive', ...guard('fees.structures.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => set.archiveStructure(schoolId, actorId, params.id, ctx)));

export const assignmentsRouter = Router();
assignmentsRouter.get('/', ...guard('fees.structures.read'), v({ query: val.assignList }), handler(({ schoolId, query }) => set.listAssignments(schoolId, query)));
assignmentsRouter.post('/', ...guard('fees.assignments.manage'), v({ body: val.assignBody }), handler(({ schoolId, actorId, body, ctx }) => set.assign(schoolId, actorId, body, ctx), { status: 201 }));
assignmentsRouter.post('/:id/cancel', ...guard('fees.assignments.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => set.cancelAssignment(schoolId, actorId, params.id, ctx)));

export const concessionsRouter = Router();
const c = concessionsRouter;
c.get('/', ...guard('fees.concessions.read'), v({ query: val.concessionList }), handler(({ schoolId, query }) => set.listConcessions(schoolId, query)));
c.post('/', ...guard('fees.concessions.request'), v({ body: val.concessionBody }), handler(({ schoolId, actorId, body, ctx }) => set.requestConcession(schoolId, actorId, body, ctx), { status: 201 }));
for (const [path, decision] of [['approve', 'approved'], ['reject', 'rejected'], ['revoke', 'revoked']]) {
  c.post(`/:id/${path}`, ...guard('fees.concessions.approve'), v({ ...id, body: val.decisionBody }), handler(({ schoolId, actorId, params, body, ctx }) => set.decideConcession(schoolId, actorId, params.id, decision, body.note, ctx)));
}

export const invoicesRouter = Router();
const i = invoicesRouter;
i.get('/', ...guard('fees.invoices.read'), v({ query: val.invoiceList }), handler(({ schoolId, grants, query }) => inv.listInvoices(schoolId, grants, query)));
i.post('/generate', ...guard('fees.invoices.create'), v({ body: val.generateBody }), handler(({ schoolId, actorId, body, ctx }) => inv.generateInvoices(schoolId, actorId, body, ctx), { status: 201 }));
i.post('/apply-late-fees', ...guard('fees.invoices.adjust'), handler(({ schoolId, actorId, ctx }) => inv.applyLateFees(schoolId, actorId, ctx)));
i.get('/:id', ...guard('fees.invoices.read'), v(id), handler(({ schoolId, grants, params }) => inv.getInvoice(schoolId, grants, params.id)));
i.post('/:id/void', ...guard('fees.invoices.void'), v({ ...id, body: val.voidBody }), handler(({ schoolId, actorId, params, body, ctx }) => inv.voidInvoice(schoolId, actorId, params.id, body, ctx)));
i.post('/:id/adjustments', ...guard('fees.invoices.adjust'), v({ ...id, body: val.adjustBody }), handler(({ schoolId, actorId, params, body, ctx }) => inv.adjustInvoice(schoolId, actorId, params.id, body, ctx), { status: 201 }));

export const reportsRouter = Router();
reportsRouter.get('/dues', ...guard('fees.reports.read'), v({ query: val.reportRange }), handler(({ schoolId, query }) => rep.duesReport(schoolId, query)));
reportsRouter.get('/collections', ...guard('fees.reports.read'), v({ query: val.reportRange }), handler(({ schoolId, query }) => rep.collectionsReport(schoolId, query)));
reportsRouter.get('/reconciliation', ...guard('fees.reports.read', 'payments.read'), handler(({ schoolId }) => rep.reconciliationReport(schoolId)));

/** GET /students/:id/fee-account: school-wide staff, or a guardian with a verified, fee-visible link. */
export const studentFeeRouter = Router();
studentFeeRouter.get('/:id/fee-account', ...guard('fees.invoices.read'), v(id), handler(async ({ schoolId, grants, params }) => buildFeeAccount(schoolId, await getFeeStudent(schoolId, grants, params.id))));
export { feeScope, scopeFilter };
