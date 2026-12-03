import ExcelJS from 'exceljs';
import { neutraliseCell } from './csv.js';

/** Same safety rules as the CSV writer: dates as ISO text, nothing that starts like a formula, and every cell written as plain text or a number. */
const cell = (v) => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : typeof v === 'number' || typeof v === 'boolean' ? v : neutraliseCell(String(v)));
const safeSheetName = (s) => String(s).replace(/[\\/*?:[\]]/g, ' ').slice(0, 31) || 'Sheet1';

/** headers: string[]; rows: any[][]. Resolves to a Buffer holding a .xlsx file. */
export async function toXlsx(sheetName, headers, rows, { title } = {}) {
  const wb = new ExcelJS.Workbook(); wb.creator = 'School ERP'; wb.created = new Date();
  const ws = wb.addWorksheet(safeSheetName(sheetName), { views: [{ state: 'frozen', ySplit: title ? 2 : 1 }] });
  if (title) { ws.addRow([cell(title)]).font = { bold: true, size: 13 }; }
  const head = ws.addRow(headers); head.font = { bold: true }; head.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFE6EC' } }; });
  for (const r of rows) ws.addRow(r.map(cell));
  ws.columns.forEach((col, i) => { const longest = Math.max(String(headers[i] ?? '').length, ...rows.slice(0, 500).map((r) => String(cell(r[i])).length)); col.width = Math.min(Math.max(longest + 2, 8), 50); });
  return Buffer.from(await wb.xlsx.writeBuffer());
}
