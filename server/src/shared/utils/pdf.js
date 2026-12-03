import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

/**
 * Small PDF toolkit. English text uses Noto Sans and Hindi (Devanagari) runs use Noto Sans Devanagari, both bundled in src/assets/fonts
 * (SIL Open Font License), so names in either script print correctly without any network access.
 */
const font = (f) => fileURLToPath(new URL(`../../assets/fonts/${f}`, import.meta.url));
const LATIN = font('NotoSans-Regular.ttf');
/** Two Devanagari fonts: fontkit cannot shape some common sequences with one of them (it throws), so each run tries the serif first and the sans second. */
const DEVA = font('NotoSerifDevanagari-Regular.ttf'); const DEVA2 = font('NotoSansDevanagari-Regular.ttf');
const isDeva = (ch) => /[\u0900-\u097F\u200C\u200D]/.test(ch);

/** Splits text into runs that each use one font. Spaces stay with the run before them. */
export function runs(text) {
  const out = [];
  for (const ch of String(text ?? '')) {
    const kind = isDeva(ch) ? 'deva' : /\s/.test(ch) && out.length ? out.at(-1).kind : 'latin';
    if (out.length && out.at(-1).kind === kind) out.at(-1).text += ch; else out.push({ kind, text: ch });
  }
  return out;
}
export const cellText = (v) => (v === null || v === undefined ? '' : v instanceof Date ? v.toISOString().slice(0, 16).replace('T', ' ') : String(v));

export function newDoc({ title, layout = 'portrait', margin = 40 } = {}) {
  const doc = new PDFDocument({ size: 'A4', layout, margin, bufferPages: true, info: { Title: String(title ?? 'Document').slice(0, 120), Producer: 'School ERP', Creator: 'School ERP' } });
  doc.registerFont('latin', LATIN); doc.registerFont('deva', DEVA); doc.registerFont('deva2', DEVA2); doc.font('latin');
  const chunks = []; doc.on('data', (c) => chunks.push(c));
  doc.finished = new Promise((resolve, reject) => { doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });
  return doc;
}

const graphemes = (t) => [...new Intl.Segmenter('hi', { granularity: 'grapheme' }).segment(t)].map((g) => g.segment);
/** True when fontkit can lay the text out with this font. It throws on a few sequences, and a throw mid-document would lose the whole PDF. */
function shapes(doc, fontName, text) { try { doc.font(fontName)._font.font.layout(text); return true; } catch { return false; } }
/** Turns one Devanagari run into drawable pieces: whole run if possible, else word by word, else character cluster by cluster, and a "?" for a cluster neither font can draw. */
export function safeDeva(doc, text) {
  const pick = (t) => ['deva', 'deva2'].find((f) => shapes(doc, f, t));
  const whole = pick(text); if (whole) return [{ font: whole, text }];
  const out = [];
  for (const word of text.split(/(\s+)/).filter(Boolean)) {
    const wf = pick(word); if (wf) { out.push({ font: wf, text: word }); continue; }
    for (const g of graphemes(word)) { const gf = pick(g); out.push(gf ? { font: gf, text: g } : { font: 'latin', text: '?' }); }
  }
  return out;
}

const pieceWidth = (doc, pieces) => pieces.reduce((w, p) => w + doc.font(p.font).widthOfString(p.text), 0);
const piecesOf = (text) => runs(text).flatMap((r) => (r.kind === 'deva' ? [r] : [{ kind: 'latin', text: r.text }]));

/**
 * Writes text with Latin and Hindi mixed. pdfkit cannot line up runs of different fonts, so this measures every piece itself and draws all pieces
 * on one shared baseline, wrapping words (and aligning left/center/right) here. Options: width, align, lineGap, lineBreak (false = one line),
 * ellipsis (cut a long single line with ...). Never throws on unshapeable text. Afterwards doc.y sits just below the text.
 */
export function write(doc, text, x, y, opts = {}) {
  const left = x ?? doc.x; const top = y ?? doc.y; const size = doc._fontSize; const asc = (doc.font('latin')._font.ascender / 1000) * size; const lh = size * 1.3 + (opts.lineGap ?? 0);
  const tokens = String(text ?? '').split(/(\s+)/).filter((t) => t !== '').map((t) => { const pieces = piecesOf(t).flatMap((r) => (r.kind === 'deva' ? safeDeva(doc, r.text) : [{ font: 'latin', text: r.text }])); return { space: /^\s+$/.test(t), pieces, w: pieceWidth(doc, pieces) }; });
  if (!tokens.length) return doc.font('latin');
  const width = opts.width; const lines = [[]]; let used = 0;
  for (const t of tokens) {
    if (t.space && opts.lineBreak === false) { lines[0].push(t); used += t.w; continue; }
    if (opts.lineBreak !== false && width && !t.space && used + t.w > width && lines.at(-1).some((k) => !k.space)) { while (lines.at(-1).at(-1)?.space) lines.at(-1).pop(); lines.push([]); used = 0; }
    if (t.space && !lines.at(-1).length) continue;
    lines.at(-1).push(t); used += t.w;
  }
  while (lines.at(-1).at(-1)?.space) lines.at(-1).pop();
  if (opts.ellipsis && width && opts.lineBreak === false) { // cut one over-long line, character cluster by cluster, and end it with an ellipsis
    const flat = lines[0].flatMap((t) => t.pieces); let total = pieceWidth(doc, flat);
    if (total > width) { const dots = [{ font: 'latin', text: '…' }]; const room = width - pieceWidth(doc, dots); const keep = []; let w = 0;
      for (const piece of flat) for (const g of graphemes(piece.text)) { const gw = doc.font(piece.font).widthOfString(g); if (w + gw > room) break; keep.push({ font: piece.font, text: g }); w += gw; }
      lines[0] = [{ pieces: [...keep, ...dots] }]; total = 0; }
  }
  lines.forEach((line, i) => {
    const lw = line.reduce((n, t) => n + (t.w ?? pieceWidth(doc, t.pieces)), 0); let cx = left;
    if (width && opts.align === 'center') cx = left + Math.max(0, (width - lw) / 2); else if (width && opts.align === 'right') cx = left + Math.max(0, width - lw);
    for (const t of line) for (const p of t.pieces) { doc.font(p.font).text(p.text, cx, top + i * lh + asc - (doc.font(p.font)._font.ascender / 1000) * size * 0, { lineBreak: false, baseline: 'alphabetic' }); cx += doc.widthOfString(p.text); }
  });
  doc.font('latin'); doc.x = left; doc.y = top + lines.length * lh;
  return doc;
}

/** Footer on every page: confidentiality line and page numbers. Call once, after all content, before doc.end(). */
export function footers(doc, note = 'Confidential: for the intended recipient only') {
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i += 1) {
    doc.switchToPage(range.start + i); const { width, height, margins } = { width: doc.page.width, height: doc.page.height, margins: doc.page.margins };
    doc.fontSize(8).fillColor('#777777'); const y = height - margins.bottom + 12;
    const keep = doc.page.margins.bottom; doc.page.margins.bottom = 0; // otherwise writing in the margin would add a page
    write(doc, note, margins.left, y, { width: width - margins.left - margins.right - 80, lineBreak: false });
    write(doc, `Page ${i + 1} of ${range.count}`, width - margins.right - 80, y, { width: 80, align: 'right', lineBreak: false });
    doc.page.margins.bottom = keep; doc.fillColor('#000000');
  }
}

/** A plain table that repeats its header on each page. Long cells are cut with an ellipsis rather than growing the row. */
export function table(doc, headers, rows, { widths, fontSize = 8, rowHeight = 16 } = {}) {
  const usable = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const w = widths ?? headers.map(() => usable / headers.length);
  const draw = (cells, bold) => {
    if (doc.y + rowHeight > doc.page.height - doc.page.margins.bottom - 20) { doc.addPage(); drawHeader(); }
    const y = doc.y; let x = doc.page.margins.left;
    if (bold) doc.save().rect(x, y - 2, usable, rowHeight).fill('#EFE6EC').restore();
    doc.fontSize(fontSize).fillColor('#111111');
    cells.forEach((c, i) => { write(doc, cellText(c), x + 3, y + 1, { width: w[i] - 6, height: rowHeight - 2, ellipsis: true, lineBreak: false }); x += w[i]; });
    doc.y = y + rowHeight; doc.x = doc.page.margins.left;
  };
  const drawHeader = () => draw(headers, true);
  drawHeader(); for (const r of rows) draw(r, false);
}
