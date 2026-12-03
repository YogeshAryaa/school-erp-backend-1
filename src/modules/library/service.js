import mongoose from 'mongoose';
import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, changedFields } from '../../shared/database/scoped.js';
import { localDateString, toUtcMidnight, addDays } from '../../shared/utils/dates.js';
import { recordAudit } from '../audit/service.js';
import { School } from '../schools/model.js';
import { Staff } from '../staff/model.js';
import { Student } from '../students/model.js';
import { SchoolClass } from '../classes/model.js';
import { notifyUsers, notifyStudentsAudience, dbReady } from '../notifications/service.js';
import { hrContext, workingDays, ymd } from '../hr/context.js';
import { addDaysYmd, zonedToUtc } from '../hr/rules.js';
import { LibraryBook, BookCopy, LibraryLoan, LibraryFine } from './model.js';
import { borrowBlocker, canMoveFine, loanDays, overdueFine, overdueWorkingDays, renewBlocker } from './rules.js';

const oid = (id) => new mongoose.Types.ObjectId(String(id));
const invalid = (path, message) => AppError.validation([{ location: 'body', path, message }]);
const OPEN = ['issued', 'overdue'];

async function addCopyDocs(schoolId, bookId, accessionNumbers) {
  if (!accessionNumbers?.length) return [];
  try { return await BookCopy.insertMany(accessionNumbers.map((a) => ({ schoolId, bookId, accessionNumber: a })), { ordered: true }); }
  catch (err) { if (err.code === 11000 || (err.writeErrors ?? []).some((w) => (w.err?.code ?? w.code) === 11000)) throw AppError.conflict('One of the accession numbers is already in use.', 'DUPLICATE_ACCESSION'); throw err; }
}
export async function listBooks(schoolId, q) {
  const { items, meta } = await listScoped(LibraryBook, schoolId, q, { filterFields: ['category', 'status'], searchFields: ['title', 'isbn', 'publisher'], sortFields: ['title', 'createdAt'], defaultSort: 'title' });
  const counts = await BookCopy.aggregate([{ $match: { schoolId: oid(schoolId), bookId: { $in: items.map((b) => b._id) } } }, { $group: { _id: { b: '$bookId', s: '$status' }, n: { $sum: 1 } } }]);
  const by = (id, s) => counts.find((c) => String(c._id.b) === String(id) && c._id.s === s)?.n ?? 0;
  const rows = items.map((b) => ({ ...b, copiesAvailable: by(b._id, 'available'), copiesTotal: ['available', 'issued', 'lost', 'damaged', 'withdrawn'].reduce((a, s) => a + by(b._id, s), 0) }));
  return { data: { books: q.available ? rows.filter((r) => r.copiesAvailable > 0) : rows }, meta };
}
export async function getBook(schoolId, id) {
  const b = await getOr404(LibraryBook, schoolId, id, 'Book');
  return { data: { book: b.toObject(), copies: await BookCopy.find({ schoolId, bookId: b._id }).sort({ accessionNumber: 1 }).lean() } };
}
export async function createBook(schoolId, actorId, { copies, ...body }, ctx) {
  let b;
  try { b = await LibraryBook.create({ ...body, schoolId, createdBy: actorId }); } catch (err) { if (err.code === 11000) throw AppError.conflict('A book with this ISBN already exists. Add copies to it instead.', 'DUPLICATE_ISBN'); throw err; }
  try { await addCopyDocs(schoolId, b._id, copies); } catch (err) { await LibraryBook.deleteOne({ _id: b._id }); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'library_books.create', resourceType: 'library_book', resourceId: b._id, changes: { title: b.title, copies: copies?.length ?? 0 } });
  return { data: { book: b.toObject() } };
}
export async function updateBook(schoolId, actorId, id, body, ctx) {
  const b = await getOr404(LibraryBook, schoolId, id, 'Book'); const before = b.toObject(); b.set(body); await b.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'library_books.update', resourceType: 'library_book', resourceId: id, changes: changedFields(before, b.toObject(), ['title', 'authors', 'publisher', 'category', 'shelfLocation', 'priceMinor']) });
  return { data: { book: b.toObject() } };
}
export async function archiveBook(schoolId, actorId, id, ctx) {
  const b = await getOr404(LibraryBook, schoolId, id, 'Book');
  if (await BookCopy.exists({ schoolId, bookId: b._id, status: 'issued' })) throw AppError.conflict('Some copies are still out on loan.', 'HAS_ACTIVE_CHILDREN');
  b.status = 'archived'; await b.save(); await BookCopy.updateMany({ schoolId, bookId: b._id, status: 'available' }, { $set: { status: 'withdrawn' } });
  await recordAudit(ctx, { schoolId, actorId, action: 'library_books.archive', resourceType: 'library_book', resourceId: id });
  return { data: { book: b.toObject() } };
}
export async function addCopies(schoolId, actorId, id, { accessionNumbers }, ctx) {
  const b = await getOr404(LibraryBook, schoolId, id, 'Book'); if (b.status !== 'active') throw AppError.conflict('The book is archived.', 'INVALID_STATE_TRANSITION');
  const docs = await addCopyDocs(schoolId, b._id, accessionNumbers);
  await recordAudit(ctx, { schoolId, actorId, action: 'library_books.add_copies', resourceType: 'library_book', resourceId: id, changes: { added: docs.length } });
  return { data: { added: docs.length } };
}
/** A copy that is out on loan cannot be re-flagged; damaged/withdrawn copies cannot be issued until made available again. */
export async function setCopyStatus(schoolId, actorId, id, copyId, { status, reason }, ctx) {
  const c = await BookCopy.findOneAndUpdate({ _id: copyId, schoolId, bookId: id, status: { $in: status === 'available' ? ['damaged', 'withdrawn'] : ['available', 'damaged'] } }, { $set: { status } }, { new: true });
  if (!c) { if (!(await BookCopy.exists({ _id: copyId, schoolId, bookId: id }))) throw AppError.notFound('Copy not found.'); throw AppError.conflict('The copy is not in a state that allows this change (copies on loan or lost cannot be changed here).', 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action: 'library_copies.status', resourceType: 'library_copy', resourceId: copyId, reason, changes: { status } });
  return { data: { copy: c.toObject() } };
}
/** Borrower lookup for the desk: names only, no contact, medical or fee data. */
export async function searchBorrowers(schoolId, { q, type }) {
  const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  if (type === 'staff') { const s = await Staff.find({ schoolId, status: 'active', $or: [{ firstName: rx }, { lastName: rx }, { employeeCode: rx }] }).select('firstName lastName employeeCode').limit(10).lean(); return { data: { borrowers: s.map((x) => ({ id: x._id, name: `${x.firstName} ${x.lastName}`.trim(), code: x.employeeCode })) } }; }
  const s = await Student.find({ schoolId, status: 'active', $or: [{ firstName: rx }, { lastName: rx }, { admissionNumber: rx }] }).select('firstName lastName admissionNumber current').limit(10).lean();
  const cls = await SchoolClass.find({ schoolId, _id: { $in: s.map((x) => x.current?.classId).filter(Boolean) } }).select('name').lean();
  return { data: { borrowers: s.map((x) => ({ id: x._id, name: `${x.firstName} ${x.lastName}`.trim(), code: x.admissionNumber, className: cls.find((c) => String(c._id) === String(x.current?.classId))?.name ?? null })) } };
}
const borrowerFilter = (l) => (l.borrowerType === 'student' ? { studentId: l.studentId } : { staffId: l.staffId });
async function borrowerState(schoolId, type, ref) {
  const f = type === 'student' ? { studentId: ref } : { staffId: ref };
  const [openLoans, overdueLoans, pendingFines] = await Promise.all([LibraryLoan.countDocuments({ schoolId, ...f, status: { $in: OPEN } }), LibraryLoan.countDocuments({ schoolId, ...f, status: 'overdue' }), LibraryFine.countDocuments({ schoolId, ...f, status: 'pending' })]);
  return { openLoans, overdueLoans, pendingFines };
}
/**
 * Issues a copy. The copy is claimed atomically (available -> issued) so two desks cannot lend the same book; a unique index on open loans
 * is the second line of defence. If the loan row cannot be created the copy is released again.
 */
export async function issueBook(schoolId, actorId, body, ctx) {
  const hr = await hrContext(schoolId); const s = hr.library;
  const ref = body.borrowerType === 'student' ? body.studentId : body.staffId;
  const exists = body.borrowerType === 'student' ? await Student.exists({ _id: ref, schoolId, status: 'active' }) : await Staff.exists({ _id: ref, schoolId, status: 'active' });
  if (!exists) throw invalid(body.borrowerType === 'student' ? 'studentId' : 'staffId', 'The borrower does not exist or is not active');
  const blocker = borrowBlocker(await borrowerState(schoolId, body.borrowerType, ref), body.borrowerType, s);
  if (blocker) throw AppError.conflict(blocker.message, blocker.code);
  const copy = await BookCopy.findOne({ schoolId, accessionNumber: body.accessionNumber.toUpperCase() }).lean();
  if (!copy) throw invalid('accessionNumber', 'No copy with that accession number');
  const claimed = await BookCopy.findOneAndUpdate({ _id: copy._id, schoolId, status: 'available' }, { $set: { status: 'issued' } }, { new: true });
  if (!claimed) throw AppError.conflict(`This copy is ${copy.status}, not available.`, 'COPY_NOT_AVAILABLE');
  const now = new Date(); const dueYmd = addDaysYmd(localDateString(now, hr.tz), loanDays(body.borrowerType, s));
  let loan;
  try { loan = await LibraryLoan.create({ schoolId, copyId: copy._id, bookId: copy.bookId, borrowerType: body.borrowerType, ...(body.borrowerType === 'student' ? { studentId: ref } : { staffId: ref }), issuedAt: now, dueAt: zonedToUtc(dueYmd, '23:59', hr.tz), issuedBy: actorId }); }
  catch (err) { await BookCopy.updateOne({ _id: copy._id, status: 'issued' }, { $set: { status: 'available' } }); throw err.code === 11000 ? AppError.conflict('This copy is already on loan.', 'COPY_NOT_AVAILABLE') : err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'library.issue', resourceType: 'library_loan', resourceId: loan._id, changes: { borrowerType: body.borrowerType, dueOn: dueYmd } });
  return { data: { loan: loan.toObject() } };
}
/** Return: closes the loan atomically, frees (or flags) the copy, and charges a late fine for working days only. A retry cannot double-charge. */
export async function returnBook(schoolId, actorId, id, { condition, damageFineMinor, note }, ctx) {
  const loan = await LibraryLoan.findOne({ _id: id, schoolId }).lean(); if (!loan) throw AppError.notFound('Loan not found.');
  if (!OPEN.includes(loan.status)) throw AppError.conflict(`This book was already ${loan.status === 'lost' ? 'recorded as lost' : 'returned'}.`, 'INVALID_STATE_TRANSITION');
  const hr = await hrContext(schoolId); const now = new Date();
  const closed = await LibraryLoan.findOneAndUpdate({ _id: id, schoolId, status: { $in: OPEN } }, { $set: { status: 'returned', returnedAt: now, returnedBy: actorId } }, { new: true });
  if (!closed) throw AppError.conflict('The loan was closed at the same moment.', 'VERSION_CONFLICT');
  await BookCopy.updateOne({ _id: loan.copyId, schoolId }, { $set: { status: condition === 'damaged' ? 'damaged' : 'available' } });
  const book = await LibraryBook.findOne({ _id: loan.bookId, schoolId }).select('priceMinor').lean();
  const dueYmd = localDateString(loan.dueAt, hr.tz); const retYmd = localDateString(now, hr.tz); const fines = [];
  if (retYmd > dueYmd) {
    const open = await workingDays(schoolId, hr, toUtcMidnight(addDaysYmd(dueYmd, 1)), toUtcMidnight(retYmd));
    const days = overdueWorkingDays(dueYmd, retYmd, open); const amount = overdueFine(days, hr.library.finePerDayMinor ?? 100, book?.priceMinor);
    if (amount > 0) fines.push(await makeFine(schoolId, actorId, loan, 'overdue', amount, days));
  }
  if (condition === 'damaged' && damageFineMinor > 0) fines.push(await makeFine(schoolId, actorId, loan, 'damaged', damageFineMinor));
  await recordAudit(ctx, { schoolId, actorId, action: 'library.return', resourceType: 'library_loan', resourceId: id, changes: { condition, fines: fines.map((f) => f.amountMinor) }, reason: note });
  return { data: { loan: closed.toObject(), fines } };
}
async function makeFine(schoolId, actorId, loan, reason, amountMinor, overdueDays) {
  try { return (await LibraryFine.create({ schoolId, loanId: loan._id, borrowerType: loan.borrowerType, ...borrowerFilter(loan), reason, amountMinor, overdueDays, createdBy: actorId })).toObject(); }
  catch (err) { if (err.code === 11000) return LibraryFine.findOne({ schoolId, loanId: loan._id, reason }).lean(); throw err; }
}
export async function renewBook(schoolId, actorId, id, ctx) {
  const loan = await LibraryLoan.findOne({ _id: id, schoolId }).lean(); if (!loan) throw AppError.notFound('Loan not found.');
  const hr = await hrContext(schoolId); const now = new Date(); const b = renewBlocker(loan, now, hr.library);
  if (b) throw AppError.conflict(b.message, b.code);
  const newDue = zonedToUtc(addDaysYmd(localDateString(loan.dueAt, hr.tz), loanDays(loan.borrowerType, hr.library)), '23:59', hr.tz);
  const upd = await LibraryLoan.findOneAndUpdate({ _id: id, schoolId, status: 'issued', renewals: loan.renewals, dueAt: { $gte: now } }, { $set: { dueAt: newDue }, $inc: { renewals: 1 } }, { new: true });
  if (!upd) throw AppError.conflict('The loan changed. Reload and retry.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: 'library.renew', resourceType: 'library_loan', resourceId: id, changes: { renewals: upd.renewals } });
  return { data: { loan: upd.toObject() } };
}
/** A lost book is charged at the book's replacement price, which must be on record. */
export async function markLost(schoolId, actorId, id, { note }, ctx) {
  const loan = await LibraryLoan.findOne({ _id: id, schoolId }).lean(); if (!loan) throw AppError.notFound('Loan not found.');
  if (!OPEN.includes(loan.status)) throw AppError.conflict('Only a book that is out can be marked lost.', 'INVALID_STATE_TRANSITION');
  const book = await LibraryBook.findOne({ _id: loan.bookId, schoolId }).select('priceMinor').lean();
  if (!book?.priceMinor) throw AppError.conflict('Set the book\'s price before recording it as lost, so the replacement charge is known.', 'PRICE_UNKNOWN');
  const closed = await LibraryLoan.findOneAndUpdate({ _id: id, schoolId, status: { $in: OPEN } }, { $set: { status: 'lost', returnedBy: actorId } }, { new: true });
  if (!closed) throw AppError.conflict('The loan was closed at the same moment.', 'VERSION_CONFLICT');
  await BookCopy.updateOne({ _id: loan.copyId, schoolId }, { $set: { status: 'lost' } });
  const fine = await makeFine(schoolId, actorId, loan, 'lost', book.priceMinor);
  await recordAudit(ctx, { schoolId, actorId, action: 'library.lost', resourceType: 'library_loan', resourceId: id, reason: note, changes: { chargeMinor: book.priceMinor } });
  return { data: { loan: closed.toObject(), fine } };
}
export async function listLoans(schoolId, q) { const { items, meta } = await listScoped(LibraryLoan, schoolId, q, { filterFields: ['status', 'studentId', 'staffId', 'bookId'], sortFields: ['issuedAt', 'dueAt'], defaultSort: '-issuedAt' }); return { data: { loans: items }, meta }; }
export async function getLoan(schoolId, id) { return { data: { loan: (await getOr404(LibraryLoan, schoolId, id, 'Loan')).toObject() } }; }
export async function listFines(schoolId, q) { const { items, meta } = await listScoped(LibraryFine, schoolId, q, { filterFields: ['status', 'studentId', 'staffId'], sortFields: ['createdAt'], defaultSort: '-createdAt' }); return { data: { fines: items }, meta }; }
async function moveFine(schoolId, id, to, set, action, actorId, ctx, reason) {
  const f = await LibraryFine.findOneAndUpdate({ _id: id, schoolId, status: 'pending' }, { $set: { status: to, ...set } }, { new: true });
  if (!f) { const e = await LibraryFine.findOne({ _id: id, schoolId }).lean(); if (!e) throw AppError.notFound('Fine not found.'); throw AppError.conflict(`This fine is already ${e.status}.`, canMoveFine(e.status, to) ? 'VERSION_CONFLICT' : 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action, resourceType: 'library_fine', resourceId: id, reason, changes: { amountMinor: f.amountMinor } });
  return { data: { fine: f.toObject() } };
}
export const collectFine = (s, a, id, { receiptNote }, ctx) => moveFine(s, id, 'paid', { paidAt: new Date(), collectedBy: a, receiptNote }, 'library_fines.collect', a, ctx);
export const waiveFine = (s, a, id, { reason }, ctx) => moveFine(s, id, 'waived', { waivedAt: new Date(), waivedBy: a, waiveReason: reason }, 'library_fines.waive', a, ctx, reason);
/** Job: open loans past their due time become "overdue" once; the borrower (and a student's guardians) get a generic reminder. */
export async function markOverdueLoans(now = new Date()) {
  let marked = 0;
  for (const school of await School.find({ status: 'active' }).select('_id').lean()) {
    const schoolId = school._id;
    const due = await LibraryLoan.find({ schoolId, status: 'issued', dueAt: { $lt: now } }).select('_id borrowerType studentId staffId').limit(500).lean();
    for (const l of due) {
      const r = await LibraryLoan.updateOne({ _id: l._id, status: 'issued' }, { $set: { status: 'overdue', overdueNotifiedAt: now } });
      if (!r.modifiedCount) continue; marked += 1;
      if (!dbReady()) continue;
      if (l.borrowerType === 'student') await notifyStudentsAudience({ schoolId, studentIds: [l.studentId], templateKey: 'library_overdue', dedupeKey: `loan:${l._id}:overdue` });
      else { const st = await Staff.findOne({ _id: l.staffId, schoolId }).select('userId').lean(); if (st?.userId) await notifyUsers({ schoolId, userIds: [String(st.userId)], templateKey: 'library_overdue', dedupeKey: `loan:${l._id}:overdue` }); }
    }
  }
  return { marked };
}
/** Parent/student view: the child's own books and what is owed. */
export async function libraryForStudent(schoolId, student) {
  const [loans, fines] = await Promise.all([LibraryLoan.find({ schoolId, studentId: student._id, status: { $in: OPEN } }).select('bookId dueAt status renewals').lean(), LibraryFine.find({ schoolId, studentId: student._id, status: 'pending' }).select('amountMinor reason').lean()]);
  const books = new Map((await LibraryBook.find({ schoolId, _id: { $in: loans.map((l) => l.bookId) } }).select('title').lean()).map((b) => [String(b._id), b.title]));
  return { data: { borrowed: loans.map((l) => ({ title: books.get(String(l.bookId)) ?? 'Book', dueAt: l.dueAt, status: l.status, renewals: l.renewals })), pendingFinesMinor: fines.reduce((a, f) => a + f.amountMinor, 0), pendingFines: fines.map((f) => ({ reason: f.reason, amountMinor: f.amountMinor })) } };
}
export { addDays, ymd };
