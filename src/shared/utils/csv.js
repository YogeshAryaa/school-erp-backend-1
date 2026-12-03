/** Minimal, strict CSV (RFC 4180): quoted fields, escaped quotes, embedded newlines, CRLF/LF, optional BOM. */
export class CsvError extends Error { constructor(message, code = 'CSV_INVALID') { super(message); this.code = code; } }

export function parseCsv(text, { maxRows = 2000, maxCols = 30, maxCell = 500 } = {}) {
  const src = String(text).replace(/^\uFEFF/, '');
  const rows = []; let row = []; let cell = ''; let inQuotes = false; let line = 1; let rowLine = 1; let sawQuote = false;
  const endCell = () => { row.push(cell); cell = ''; sawQuote = false; };
  const endRow = () => { endCell(); if (!(row.length === 1 && row[0].trim() === '')) rows.push({ line: rowLine, cells: row }); row = []; rowLine = line + 1; };
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') { if (src[i + 1] === '"') { cell += '"'; i += 1; } else inQuotes = false; }
      else { if (ch === '\n') line += 1; cell += ch; }
    } else if (ch === '"' && cell === '' && !sawQuote) { inQuotes = true; sawQuote = true; }
    else if (ch === '"') throw new CsvError(`Unexpected quote on line ${line}`);
    else if (ch === ',') endCell();
    else if (ch === '\r') { /* handled with \n */ }
    else if (ch === '\n') { endRow(); line += 1; }
    else cell += ch;
    if (cell.length > maxCell) throw new CsvError(`A cell on line ${line} is longer than ${maxCell} characters`, 'CSV_CELL_TOO_LONG');
  }
  if (inQuotes) throw new CsvError('A quoted field was never closed');
  if (cell !== '' || row.length) endRow();
  if (!rows.length) throw new CsvError('The file is empty', 'CSV_EMPTY');
  const headers = rows[0].cells.map((h) => h.trim().toLowerCase());
  if (headers.length > maxCols) throw new CsvError(`At most ${maxCols} columns are allowed`, 'CSV_TOO_WIDE');
  if (new Set(headers).size !== headers.length || headers.some((h) => !h)) throw new CsvError('Column headings must be unique and not blank', 'CSV_BAD_HEADER');
  const body = rows.slice(1);
  if (body.length > maxRows) throw new CsvError(`At most ${maxRows} rows are allowed per file`, 'CSV_TOO_LONG');
  return { headers, rows: body.map((r) => ({ line: r.line, values: Object.fromEntries(headers.map((h, i) => [h, (r.cells[i] ?? '').trim()])), extraCells: r.cells.length > headers.length })) };
}

/** Spreadsheet formula injection: a cell that starts with = + - @ (or tab/CR) would run as a formula, so it is made text. */
export const neutraliseCell = (v) => { if (typeof v !== 'string') return v; return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; };
const esc = (v) => { const s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(neutraliseCell(v)); return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
/** UTF-8 with a BOM so Excel reads Hindi and other scripts correctly. */
export const toCsv = (headers, rows) => `\uFEFF${[headers, ...rows].map((r) => r.map(esc).join(',')).join('\r\n')}\r\n`;

/** Rupees text to integer paise without floating point: "250.5" -> 25050. Returns null when invalid. */
export function rupeesToPaise(text) {
  const m = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(String(text).trim());
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0') || 0) : null;
}
