import { z } from 'zod';
import { rupeesToPaise } from '../../shared/utils/csv.js';
import { LibraryBook, BookCopy } from '../library/model.js';
import { InventoryItem } from '../facilities/model.js';
import { studentsHandler, staffHandler, guardiansHandler } from './people.js';

const MAX_ERRORS = 200;
const list = (s) => (s ? s.split(';').map((x) => x.trim()).filter(Boolean) : []);
const code = z.string().trim().regex(/^[A-Za-z0-9_./-]{2,30}$/, 'Letters, digits and - _ . / (2-30)');

/**
 * Each import type says which columns it reads, how a row is validated, which keys already exist (conflicts are errors: an import
 * only ever ADDS records), and how a validated row is created. Rows are validated all together; nothing is created unless every row is valid.
 */
export const HANDLERS = {
  library_books: {
    permission: 'library.books.manage', columns: ['title', 'authors', 'isbn', 'publisher', 'category', 'language', 'shelf_location', 'price_rupees', 'accession_numbers'],
    row: z.object({ title: z.string().min(1).max(200), authors: z.string().max(400).optional(), isbn: z.string().regex(/^[0-9Xx-]{10,17}$/, 'Invalid ISBN').or(z.literal('')).optional(), publisher: z.string().max(100).optional(), category: z.string().max(50).optional(), language: z.string().max(30).optional(),
      shelf_location: z.string().max(50).optional(), price_rupees: z.string().refine((v) => v === '' || rupeesToPaise(v) !== null, 'Price must look like 250 or 250.50').optional(), accession_numbers: z.string().min(1, 'At least one accession number is needed') }).strict(),
    keys: (r) => ({ isbn: r.isbn || null, accessions: list(r.accession_numbers).map((a) => a.toUpperCase()) }),
    extraChecks: (r) => list(r.accession_numbers).filter((a) => !code.safeParse(a).success).map((a) => ({ field: 'accession_numbers', message: `Invalid accession number "${a}"` })),
    async conflicts(schoolId, rows) {
      const isbns = rows.map((r) => r.k.isbn).filter(Boolean); const acc = rows.flatMap((r) => r.k.accessions);
      const [books, copies] = await Promise.all([isbns.length ? LibraryBook.find({ schoolId, isbn: { $in: isbns } }).select('isbn').lean() : [], acc.length ? BookCopy.find({ schoolId, accessionNumber: { $in: acc } }).select('accessionNumber').lean() : []]);
      return { isbn: new Set(books.map((b) => b.isbn)), accession: new Set(copies.map((c) => c.accessionNumber)) };
    },
    rowConflicts: (r, ex) => [...(r.k.isbn && ex.isbn.has(r.k.isbn) ? [{ field: 'isbn', message: 'This ISBN is already in the catalogue' }] : []), ...r.k.accessions.filter((a) => ex.accession.has(a)).map((a) => ({ field: 'accession_numbers', message: `Accession number ${a} already exists` }))],
    duplicateKeys: (r) => [...(r.k.isbn ? [`isbn:${r.k.isbn}`] : []), ...r.k.accessions.map((a) => `acc:${a}`)],
    async create(schoolId, actorId, r) {
      let book; try { book = await LibraryBook.create({ schoolId, createdBy: actorId, title: r.v.title, authors: list(r.v.authors), ...(r.v.isbn && { isbn: r.v.isbn }), publisher: r.v.publisher || undefined, category: r.v.category || undefined, language: r.v.language || undefined, shelfLocation: r.v.shelf_location || undefined, ...(r.v.price_rupees && { priceMinor: rupeesToPaise(r.v.price_rupees) }) }); }
      catch (err) { if (err.code === 11000) return 'skipped'; throw err; }
      try { await BookCopy.insertMany(r.k.accessions.map((a) => ({ schoolId, bookId: book._id, accessionNumber: a })), { ordered: true }); } catch (err) { await LibraryBook.deleteOne({ _id: book._id }); if (err.code === 11000 || err.writeErrors) return 'skipped'; throw err; }
      return 'created';
    },
  },
  inventory_items: {
    permission: 'inventory.items.create', columns: ['item_code', 'name', 'category', 'unit', 'reorder_level'],
    row: z.object({ item_code: code, name: z.string().min(2).max(100), category: z.string().max(50).optional(), unit: z.string().min(1).max(20), reorder_level: z.string().regex(/^\d{1,7}$/, 'A whole number').or(z.literal('')).optional() }).strict(),
    keys: (r) => ({ code: r.item_code.toUpperCase() }),
    extraChecks: () => [],
    async conflicts(schoolId, rows) { const found = await InventoryItem.find({ schoolId, itemCode: { $in: rows.map((r) => r.k.code) } }).select('itemCode').lean(); return new Set(found.map((i) => i.itemCode)); },
    rowConflicts: (r, ex) => (ex.has(r.k.code) ? [{ field: 'item_code', message: 'This item code already exists' }] : []),
    duplicateKeys: (r) => [`code:${r.k.code}`],
    async create(schoolId, actorId, r) { // opening stock is never imported: it is a transaction
      try { await InventoryItem.create({ schoolId, createdBy: actorId, itemCode: r.v.item_code, name: r.v.name, category: r.v.category || undefined, unit: r.v.unit, reorderLevel: r.v.reorder_level ? Number(r.v.reorder_level) : 0, stock: 0 }); return 'created'; }
      catch (err) { if (err.code === 11000) return 'skipped'; throw err; }
    },
  },
};
HANDLERS.students = studentsHandler; HANDLERS.staff = staffHandler; HANDLERS.guardians = guardiansHandler;
export { MAX_ERRORS };
/** Pure row validation: schema, extra rules and duplicate keys inside the file. Returns { rows (valid, with parsed keys), errors }. */
export function validateRows(handler, parsed) {
  const errors = []; const good = []; const seen = new Map();
  const push = (line, field, message) => { if (errors.length < MAX_ERRORS) errors.push({ line, field, message }); else errors.overflow = true; };
  for (const r of parsed.rows) {
    const missing = handler.columns.filter((c) => !(c in r.values)); if (missing.length) { push(r.line, missing[0], `Missing column "${missing[0]}"`); continue; }
    const unknown = Object.keys(r.values).filter((k) => !handler.columns.includes(k)); if (unknown.length) { push(r.line, unknown[0], `Unknown column "${unknown[0]}"`); continue; }
    if (r.extraCells) { push(r.line, null, 'This row has more cells than the header'); continue; }
    const res = handler.row.safeParse(r.values);
    if (!res.success) { for (const issue of res.error.issues.slice(0, 3)) push(r.line, issue.path.join('.'), issue.message); continue; }
    const row = { line: r.line, v: res.data, k: handler.keys(res.data) };
    const extra = handler.extraChecks(res.data); if (extra.length) { for (const e of extra) push(r.line, e.field, e.message); continue; }
    let dup = false; for (const key of handler.duplicateKeys(row)) { if (seen.has(key)) { push(r.line, key.split(':')[0], `Repeated in this file (first on line ${seen.get(key)})`); dup = true; break; } seen.set(key, r.line); }
    if (!dup) good.push(row);
  }
  return { rows: good, errors };
}
