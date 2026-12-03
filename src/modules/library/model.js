import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const base = { schoolId: { type: ObjectId, ref: 'School', required: true } };
const minor = { type: Number, min: 0, validate: Number.isInteger };

const book = new mongoose.Schema({ ...base, title: { type: String, required: true, trim: true, maxlength: 200 }, authors: { type: [String], default: [] }, isbn: { type: String, trim: true, maxlength: 20 }, publisher: { type: String, trim: true, maxlength: 100 },
  category: { type: String, trim: true, maxlength: 50 }, language: { type: String, trim: true, maxlength: 30 }, shelfLocation: { type: String, trim: true, maxlength: 50 }, priceMinor: minor, status: { type: String, enum: ['active', 'archived'], default: 'active' }, createdBy: { type: ObjectId, required: true } }, { timestamps: true });
book.index({ schoolId: 1, isbn: 1 }, { unique: true, partialFilterExpression: { isbn: { $type: 'string' } } }); book.index({ schoolId: 1, title: 1 }); book.index({ schoolId: 1, category: 1 });
export const LibraryBook = mongoose.models.LibraryBook || mongoose.model('LibraryBook', book);

const copy = new mongoose.Schema({ ...base, bookId: { type: ObjectId, ref: 'LibraryBook', required: true }, accessionNumber: { type: String, required: true, uppercase: true, trim: true, maxlength: 30 },
  status: { type: String, enum: ['available', 'issued', 'lost', 'damaged', 'withdrawn'], default: 'available' } }, { timestamps: true, optimisticConcurrency: true });
copy.index({ schoolId: 1, accessionNumber: 1 }, { unique: true }); copy.index({ schoolId: 1, bookId: 1, status: 1 });
export const BookCopy = mongoose.models.BookCopy || mongoose.model('BookCopy', copy);

const loan = new mongoose.Schema({ ...base, copyId: { type: ObjectId, required: true }, bookId: { type: ObjectId, required: true }, borrowerType: { type: String, enum: ['student', 'staff'], required: true }, studentId: ObjectId, staffId: ObjectId,
  issuedAt: { type: Date, required: true }, dueAt: { type: Date, required: true }, returnedAt: Date, renewals: { type: Number, default: 0 }, status: { type: String, enum: ['issued', 'overdue', 'returned', 'lost'], default: 'issued' },
  issuedBy: { type: ObjectId, required: true }, returnedBy: ObjectId, overdueNotifiedAt: Date }, { timestamps: true });
loan.index({ schoolId: 1, copyId: 1 }, { unique: true, partialFilterExpression: { status: { $in: ['issued', 'overdue'] } }, name: 'one_open_loan_per_copy' }); // a copy can only be out once
loan.index({ schoolId: 1, studentId: 1, status: 1 }); loan.index({ schoolId: 1, staffId: 1, status: 1 }); loan.index({ schoolId: 1, status: 1, dueAt: 1 });
export const LibraryLoan = mongoose.models.LibraryLoan || mongoose.model('LibraryLoan', loan);

const fine = new mongoose.Schema({ ...base, loanId: { type: ObjectId, required: true }, borrowerType: { type: String, enum: ['student', 'staff'], required: true }, studentId: ObjectId, staffId: ObjectId, reason: { type: String, enum: ['overdue', 'lost', 'damaged'], required: true },
  amountMinor: { ...minor, required: true }, overdueDays: Number, status: { type: String, enum: ['pending', 'paid', 'waived'], default: 'pending' }, paidAt: Date, collectedBy: ObjectId, receiptNote: String, waivedBy: ObjectId, waivedAt: Date, waiveReason: String, createdBy: { type: ObjectId, required: true } }, { timestamps: true });
fine.index({ schoolId: 1, loanId: 1, reason: 1 }, { unique: true }); // one fine of each kind per loan, so a retried return cannot double-charge
fine.index({ schoolId: 1, studentId: 1, status: 1 }); fine.index({ schoolId: 1, staffId: 1, status: 1 });
export const LibraryFine = mongoose.models.LibraryFine || mongoose.model('LibraryFine', fine);
