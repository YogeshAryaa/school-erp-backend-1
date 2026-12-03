import { describe, it, expect } from 'vitest';
import { parseCsv, toCsv, neutraliseCell, rupeesToPaise, CsvError } from '../../src/shared/utils/csv.js';
import { sanitiseChanges } from '../../src/modules/audit/service.js';
import { HANDLERS, validateRows } from '../../src/modules/imports/handlers.js';
import { EXPORT_TYPES, schoolWide, MAX_EXPORT_ROWS } from '../../src/modules/exports/rules.js';
import { signExportToken, verifyExportToken } from '../../src/modules/exports/service.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { PERMISSION_SET } from '../../src/shared/permissions/catalogue.js';
const by = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, r]));

describe('CSV reading and writing', () => {
  it('parses quotes, escaped quotes, embedded newlines, CRLF and a BOM; maps cells to lowercase headings', () => {
    const p = parseCsv('\uFEFFTitle,Authors\r\n"Wings of Fire","Kalam; Tiwari"\r\n"Say ""hi""","line1\nline2"\r\n\r\n');
    expect(p.headers).toEqual(['title', 'authors']); expect(p.rows.map((r) => r.values)).toEqual([{ title: 'Wings of Fire', authors: 'Kalam; Tiwari' }, { title: 'Say "hi"', authors: 'line1\nline2' }]); expect(p.rows[0].line).toBe(2);
  });
  it('rejects malformed, oversized and ambiguous files with a clear code', () => {
    const code = (fn) => { try { fn(); } catch (e) { return e instanceof CsvError ? e.code : 'other'; } return null; };
    expect(code(() => parseCsv(''))).toBe('CSV_EMPTY'); expect(code(() => parseCsv('a,a\n1,2'))).toBe('CSV_BAD_HEADER'); expect(code(() => parseCsv('a,\n1,2'))).toBe('CSV_BAD_HEADER');
    expect(code(() => parseCsv('a\n"unclosed'))).toBe('CSV_INVALID'); expect(code(() => parseCsv(`a\n${'x'.repeat(600)}`))).toBe('CSV_CELL_TOO_LONG'); expect(code(() => parseCsv('a\n1\n2\n3', { maxRows: 2 }))).toBe('CSV_TOO_LONG'); expect(code(() => parseCsv('a,b,c', { maxCols: 2 }))).toBe('CSV_TOO_WIDE');
  });
  it('writes safe CSV: quoting, no formula injection, Hindi preserved with a BOM', () => {
    expect(['=1+1', '+91 98', '-5', '@SUM(A1)', 'Asha', '\tx'].map(neutraliseCell)).toEqual(["'=1+1", "'+91 98", "'-5", "'@SUM(A1)", 'Asha', "'\tx"]); expect(neutraliseCell(-5)).toBe(-5);
    const out = toCsv(['Name', 'Note'], [['आशा', 'a,"b"'], ['=cmd', 'line1\nline2']]);
    expect(out.startsWith('\uFEFFName,Note\r\n')).toBe(true); expect(out).toContain('आशा,"a,""b"""'); expect(out).toContain("'=cmd,\"line1\nline2\""); expect(parseCsv(out).rows[0].values.note).toBe('a,"b"');
  });
  it('converts rupees to paise with no floating point', () => {
    expect(['250', '250.5', '250.50', '0.07', '12345678.99'].map(rupeesToPaise)).toEqual([25000, 25050, 25050, 7, 1234567899]); for (const bad of ['', '1.234', '-5', '1e3', 'abc', '1,000']) expect(rupeesToPaise(bad), bad).toBeNull();
  });
});

describe('audit entries never carry secrets', () => {
  it('masks sensitive keys at any depth, shortens long text, bounds depth and size', () => {
    const out = sanitiseChanges({ name: 'x', password: 'p', nested: { apiToken: 't', ok: 1, deeper: { cardNumber: '4111', a: { b: { c: { d: { e: 1 } } } } } }, list: Array.from({ length: 80 }, (_, i) => i), long: 'y'.repeat(500), when: new Date('2026-01-01') });
    expect(out.password).toBe('[redacted]'); expect(out.nested.apiToken).toBe('[redacted]'); expect(out.nested.deeper.cardNumber).toBe('[redacted]'); expect(out.nested.ok).toBe(1); expect(out.list).toHaveLength(50); expect(out.long.length).toBe(301); expect(out.when).toBeInstanceOf(Date);
    expect(JSON.stringify(out)).not.toMatch(/"p"|4111/); expect(sanitiseChanges(null)).toBeNull(); expect(sanitiseChanges(5)).toBe(5);
  });
});

describe('imports validate everything before creating anything', () => {
  const run = (type, text) => validateRows(HANDLERS[type], parseCsv(text));
  it('library_books: good rows pass; bad prices, ISBNs, accession numbers, missing and unknown columns are reported with line numbers', () => {
    const head = 'title,authors,isbn,publisher,category,language,shelf_location,price_rupees,accession_numbers\n';
    const ok = run('library_books', `${head}Wings of Fire,Kalam;Tiwari,978-8173711466,UP,Biography,English,A1,250.50,ACC-1;ACC-2\nGodan,Premchand,,Rajkamal,Fiction,Hindi,B2,,ACC-3`);
    expect(ok.errors).toEqual([]); expect(ok.rows).toHaveLength(2); expect(ok.rows[0].k).toEqual({ isbn: '978-8173711466', accessions: ['ACC-1', 'ACC-2'] });
    const bad = run('library_books', `${head},,,,,,,abc,\nOk,,12345,,,,,,A B C\nGood,,,,,,,10,ACC-9\nGood2,,,,,,,10,ACC-9`);
    expect(bad.errors.map((e) => [e.line, e.field])).toEqual(expect.arrayContaining([[2, 'title'], [2, 'price_rupees'], [2, 'accession_numbers'], [3, 'isbn'], [5, 'acc']])); expect(bad.errors.find((e) => e.line === 5).message).toMatch(/Repeated in this file \(first on line 4\)/);
    expect(run('library_books', 'title\nX').errors[0].message).toMatch(/Missing column/); expect(run('library_books', `${head.trim()},extra\nT,,,,,,,,ACC-1,zz`).errors[0].message).toMatch(/Unknown column|more cells/);
  });
  it('inventory_items: codes unique inside the file; opening stock cannot be imported', () => {
    const ok = run('inventory_items', 'item_code,name,category,unit,reorder_level\nPEN-1,Blue pen,Stationery,pcs,50\nPEN-2,Red pen,Stationery,pcs,'); expect(ok.errors).toEqual([]); expect(ok.rows.map((r) => r.k.code)).toEqual(['PEN-1', 'PEN-2']);
    expect(run('inventory_items', 'item_code,name,category,unit,reorder_level\nA1,One,,pcs,5\na1,Again,,pcs,5').errors[0].message).toMatch(/Repeated/); expect(run('inventory_items', 'item_code,name,category,unit,reorder_level,stock\nA1,One,,pcs,5,100').errors[0].message).toMatch(/Unknown column/);
    expect(run('inventory_items', 'item_code,name,category,unit,reorder_level\nA1,One,,pcs,-5').errors[0].field).toBe('reorder_level');
  });
  it('conflicts with existing records are errors, never overwrites', () => {
    const h = HANDLERS.inventory_items; const rows = [{ line: 2, k: { code: 'PEN-1' } }, { line: 3, k: { code: 'NEW-1' } }];
    expect(rows.flatMap((r) => h.rowConflicts(r, new Set(['PEN-1'])).map((e) => [r.line, e.field]))).toEqual([[2, 'item_code']]);
    const lb = HANDLERS.library_books; const r = { line: 2, k: { isbn: '978', accessions: ['A1', 'A2'] } }; expect(lb.rowConflicts(r, { isbn: new Set(['978']), accession: new Set(['A2']) }).map((e) => e.field)).toEqual(['isbn', 'accession_numbers']);
  });
});

describe('exports', () => {
  it('every export needs school-wide read access to the data itself', () => {
    expect(schoolWide([{ code: 'students.read', scope: { type: 'school' } }], 'students.read')).toBe(true); expect(schoolWide([{ code: 'students.read', scope: { type: 'assigned_classes' } }], 'students.read')).toBe(false); expect(schoolWide([{ code: 'staff.read', scope: { type: 'school' } }], 'students.read')).toBe(false);
    for (const [type, d] of Object.entries(EXPORT_TYPES)) { expect(PERMISSION_SET.has(d.permission), type).toBe(true); expect(d.headers.join(' ')).not.toMatch(/salary|phone|email|birth|address|medical|aadhaar/i); }
    expect(MAX_EXPORT_ROWS).toBe(20000);
  });
  it('download links are signed, expire, cannot be tampered with, and are not interchangeable with document links', () => {
    const now = Date.now(); const t = signExportToken({ e: 'a', s: 'b', u: 'c' }, 300, now);
    expect(verifyExportToken(t, now + 1000)).toMatchObject({ e: 'a', s: 'b', u: 'c' }); expect(verifyExportToken(t, now + 301_000)).toBeNull();
    const [payload, sig] = t.split('.'); const forged = Buffer.from(JSON.stringify({ e: 'z', s: 'b', u: 'c', exp: 9999999999 })).toString('base64url');
    expect(verifyExportToken(`${forged}.${sig}`, now)).toBeNull(); expect(verifyExportToken(`${payload}.${sig.slice(0, -2)}xx`, now)).toBeNull(); expect(verifyExportToken('garbage', now)).toBeNull(); expect(verifyExportToken('', now)).toBeNull();
  });
  it('who may export, import and read the audit log', () => {
    expect(by.PARENT.permissions.some((p) => /^(exports|imports|audit_logs)/.test(p))).toBe(false); expect(by.STUDENT.permissions.some((p) => /^(exports|imports|audit_logs)/.test(p))).toBe(false);
    for (const k of ['TEACHER', 'GATE_GUARD', 'BUS_DRIVER', 'HOUSEKEEPING_WORKER', 'ACCOUNTANT']) expect(by[k].permissions.some((p) => /^(imports|audit_logs)\./.test(p)), k).toBe(false);
    expect(by.LIBRARIAN.permissions).toContain('imports.commit'); expect(by.INVENTORY_OFFICER.permissions).toContain('imports.commit'); expect(by.SCHOOL_ADMIN.permissions).toEqual(expect.arrayContaining(['imports.commit', 'exports.download', 'audit_logs.read']));
    for (const r of ROLE_TEMPLATES) for (const p of r.permissions) expect(PERMISSION_SET.has(p), `${r.key}:${p}`).toBe(true);
  });
});
