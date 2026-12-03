import { Router } from 'express';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import * as s from './service.js';
import * as val from './validation.js';

const id = { params: val.idParams };
export const booksRouter = Router();
const b = booksRouter;
b.get('/', ...guard('library.books.read'), v({ query: val.bookList }), handler(({ schoolId, query }) => s.listBooks(schoolId, query)));
b.post('/', ...guard('library.books.manage'), v({ body: val.bookBody }), handler(({ schoolId, actorId, body, ctx }) => s.createBook(schoolId, actorId, body, ctx), { status: 201 }));
b.get('/:id', ...guard('library.books.read'), v(id), handler(({ schoolId, params }) => s.getBook(schoolId, params.id)));
b.patch('/:id', ...guard('library.books.manage'), v({ ...id, body: val.bookUpdate }), handler(({ schoolId, actorId, params, body, ctx }) => s.updateBook(schoolId, actorId, params.id, body, ctx)));
b.delete('/:id', ...guard('library.books.manage'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.archiveBook(schoolId, actorId, params.id, ctx)));
b.post('/:id/copies', ...guard('library.books.manage'), v({ ...id, body: val.copiesBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.addCopies(schoolId, actorId, params.id, body, ctx), { status: 201 }));
b.post('/:id/copies/:copyId/status', ...guard('library.books.manage'), v({ params: val.copyParams, body: val.copyStatusBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.setCopyStatus(schoolId, actorId, params.id, params.copyId, body, ctx)));

export const loansRouter = Router();
const l = loansRouter;
l.get('/', ...guard('library.loans.read'), v({ query: val.loanList }), handler(({ schoolId, query }) => s.listLoans(schoolId, query)));
l.get('/borrowers', ...guard('library.loans.issue'), v({ query: val.borrowerSearch }), handler(({ schoolId, query }) => s.searchBorrowers(schoolId, query)));
l.post('/', ...guard('library.loans.issue'), v({ body: val.issueBody }), handler(({ schoolId, actorId, body, ctx }) => s.issueBook(schoolId, actorId, body, ctx), { status: 201 }));
l.get('/:id', ...guard('library.loans.read'), v(id), handler(({ schoolId, params }) => s.getLoan(schoolId, params.id)));
l.post('/:id/return', ...guard('library.loans.return'), v({ ...id, body: val.returnBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.returnBook(schoolId, actorId, params.id, body, ctx)));
l.post('/:id/renew', ...guard('library.loans.renew'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.renewBook(schoolId, actorId, params.id, ctx)));
l.post('/:id/lost', ...guard('library.loans.return'), v({ ...id, body: val.lostBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.markLost(schoolId, actorId, params.id, body, ctx)));

export const finesRouter = Router();
finesRouter.get('/', ...guard('library.fines.read'), v({ query: val.fineList }), handler(({ schoolId, query }) => s.listFines(schoolId, query)));
finesRouter.post('/:id/collect', ...guard('library.fines.collect'), v({ ...id, body: val.collectBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.collectFine(schoolId, actorId, params.id, body, ctx)));
finesRouter.post('/:id/waive', ...guard('library.fines.waive'), v({ ...id, body: val.waiveBody }), handler(({ schoolId, actorId, params, body, ctx }) => s.waiveFine(schoolId, actorId, params.id, body, ctx)));
