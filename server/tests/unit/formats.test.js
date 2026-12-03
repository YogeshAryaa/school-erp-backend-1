import { describe, it, expect, afterEach, vi } from 'vitest';
import request from 'supertest';
import ExcelJS from 'exceljs';
import app from '../../src/app.js';
import { actAs, USER, SCHOOL } from '../helpers/actAs.js';
import { toXlsx } from '../../src/shared/utils/xlsx.js';
import { newDoc, write, table, footers, runs } from '../../src/shared/utils/pdf.js';
import { ExportJob } from '../../src/modules/exports/model.js';
import { storage } from '../../src/modules/documents/storage.js';
import { signExportToken } from '../../src/modules/exports/service.js';

afterEach(() => vi.restoreAllMocks());

describe('Excel output is safe and keeps Hindi', () => {
  it('writes text cells that can never run as formulas, keeps numbers as numbers, dates as ISO text', async () => {
    const buf = await toXlsx('Students: 2026/27?', ['Name', 'Note', 'Qty'], [['आशा वर्मा', '=HYPERLINK("http://evil")', 5], ['+91 98', '@SUM(A1)', new Date('2026-04-01T00:00:00Z')]]);
    expect(buf.subarray(0, 2).toString()).toBe('PK');
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf); const ws = wb.worksheets[0];
    expect(ws.name).toBe('Students  2026 27 '); // characters Excel forbids in sheet names are replaced
    const cell = (r, c) => ws.getRow(r).getCell(c);
    expect(cell(2, 1).value).toBe('आशा वर्मा'); expect(cell(2, 2).value).toBe("'=HYPERLINK(\"http://evil\")"); expect(typeof cell(2, 2).value).toBe('string'); expect(cell(2, 3).value).toBe(5);
    expect(cell(3, 1).value).toBe("'+91 98"); expect(cell(3, 2).value).toBe("'@SUM(A1)"); expect(cell(3, 3).value).toBe('2026-04-01T00:00:00.000Z');
    for (const r of [2, 3]) for (const c of [1, 2, 3]) expect(cell(r, c).formula).toBeUndefined();
  });
});

describe('PDF output', () => {
  it('splits mixed English and Hindi text into runs that use the right font', () => {
    expect(runs('Asha आशा Verma').map((r) => r.kind)).toEqual(['latin', 'deva', 'latin']);
    expect(runs('').length).toBe(0); expect(runs(null).length).toBe(0);
  });
  it('builds a multi-page table with repeating headers and page numbers', async () => {
    const doc = newDoc({ title: 'Test', layout: 'landscape' }); doc.fontSize(12); write(doc, 'विद्यार्थी सूची / Student list', 40, 40); doc.y = 70;
    table(doc, ['Admission', 'Name'], Array.from({ length: 120 }, (_, i) => [`ADM-${i}`, i % 2 ? 'आशा वर्मा' : 'Ravi Singh'])); footers(doc); doc.end();
    const buf = await doc.finished; const text = buf.toString('latin1');
    expect(text.startsWith('%PDF-')).toBe(true); expect((text.match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThan(2)
  });
});

describe('exports in other formats', () => {
  const post = (token, body) => request(app).post('/api/v1/exports').set('authorization', token).send(body);
  it('rejects a format that is not csv, xlsx or pdf', async () => {
    const res = await post(actAs(['exports.create', 'students.read']), { exportType: 'students', format: 'docx' });
    expect(res.status).toBe(400);
  });
  it('still needs school-wide read access to the data, whatever the format', async () => {
    const res = await post(actAs(['exports.create', 'students.read'], { scope: 'assigned_classes' }), { exportType: 'students', format: 'xlsx' });
    expect([res.status, res.body.error?.code]).toEqual([403, 'FORBIDDEN']);
  });
  it.each([['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'], ['pdf', 'application/pdf', 'pdf'], ['csv', 'text/csv', 'csv'], [undefined, 'text/csv', 'csv']])('a %s export downloads with the right type and file name', async (format, type, ext) => {
    const job = { _id: '64b7f0c2a1b2c3d4e5f60aa1', exportType: 'students', format, createdAt: new Date('2026-05-02T00:00:00Z'), storageKey: 'k' };
    vi.spyOn(ExportJob, 'findOne').mockResolvedValue(job); vi.spyOn(ExportJob, 'updateOne').mockResolvedValue({}); vi.spyOn(storage, 'get').mockResolvedValue(Buffer.from('data'));
    actAs([]); // stubs the audit write
    const token = signExportToken({ e: job._id, s: SCHOOL, u: USER });
    const res = await request(app).get(`/api/v1/exports/download/${token}`);
    expect(res.status).toBe(200); expect(res.headers['content-type']).toContain(type); expect(res.headers['content-disposition']).toContain(`students-2026-05-02.${ext}`); expect(res.headers['cache-control']).toBe('no-store');
  });
});
