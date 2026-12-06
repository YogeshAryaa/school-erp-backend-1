import { AppError } from '../../shared/errors/AppError.js';
import { listScoped } from '../../shared/database/scoped.js';
import { parseCsv, CsvError } from '../../shared/utils/csv.js';
import { recordAudit } from '../audit/service.js';
import { hasPermission } from '../permissions/service.js';
import { storage } from '../documents/storage.js';
import { ImportJob } from './model.js';
import { HANDLERS, validateRows } from './handlers.js';

const MAX_BYTES = 2 * 1024 * 1024; const STALE_MS = 10 * 60000;
const handlerFor = (type, access) => { const h = HANDLERS[type]; if (!h) throw AppError.validation([{ location: 'body', path: 'importType', message: `Unknown import type. Choose one of: ${Object.keys(HANDLERS).join(', ')}` }]); if (!hasPermission(access.grants, h.permission)) throw AppError.forbidden(`You need the right to create this kind of record to import it (${h.permission}).`); return h; };
const mine = async (schoolId, actorId, id) => { const j = await ImportJob.findOne({ _id: id, schoolId, createdBy: actorId }); if (!j) throw AppError.notFound('Import not found.'); return j; };

export const templateFor = (type, access) => ({ data: { importType: type, columns: handlerFor(type, access).columns, notes: 'Comma-separated, first row = column names, UTF-8. Lists inside a cell are separated by semicolons. An import only adds new records; it never changes existing ones.' } });
/** Upload stores the raw file privately; nothing is read into the database until it is validated and committed. */
export async function createImport(schoolId, actorId, access, importType, file, ctx) {
  handlerFor(importType, access);
  if (!file?.buffer?.length) throw AppError.validation([{ location: 'body', path: 'file', message: 'Attach a CSV file' }]);
  if (file.size > MAX_BYTES) throw AppError.validation([{ location: 'body', path: 'file', message: 'The file is larger than 2 MB' }]);
  if (file.buffer.includes(0)) throw AppError.validation([{ location: 'body', path: 'file', message: 'This does not look like a text CSV file' }]);
  const storageKey = await storage.put(schoolId, file.buffer);
  const job = await ImportJob.create({ schoolId, importType, originalName: String(file.originalname ?? 'import.csv').slice(0, 200), sizeBytes: file.size, storageKey, createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'imports.create', resourceType: 'import', resourceId: job._id, changes: { importType, sizeBytes: file.size } });
  return { data: { import: strip(job.toObject()) } };
}
const strip = ({ storageKey, ...rest }) => rest;
export async function listMine(schoolId, actorId, q) { const { items, meta } = await listScoped(ImportJob, schoolId, q, { filterFields: ['status', 'importType'], sortFields: ['createdAt'], defaultSort: '-createdAt', extra: { createdBy: actorId }, select: '-storageKey' }); return { data: { imports: items }, meta }; }
export async function getImport(schoolId, actorId, id) { return { data: { import: strip((await mine(schoolId, actorId, id)).toObject()) } }; }
async function load(job) { const { rows, headers } = parseCsv((await storage.get(job.storageKey)).toString('utf8')); return { rows, headers }; }

/** Validation reads every row, applies the rules and checks conflicts with existing records. All rows must pass or nothing can be committed. */
export async function validateImport(schoolId, actorId, access, id, ctx) {
  const job = await mine(schoolId, actorId, id); const h = handlerFor(job.importType, access);
  if (!['uploaded', 'failed', 'ready'].includes(job.status)) throw AppError.conflict(`A ${job.status} import cannot be validated.`, 'INVALID_STATE_TRANSITION');
  let result;
  try {
    const parsed = parseCsv((await storage.get(job.storageKey)).toString('utf8'));
    result = validateRows(h, parsed); result.total = parsed.rows.length;
    if (!result.errors.length) { const ex = await h.conflicts(schoolId, result.rows); for (const r of result.rows) for (const e of h.rowConflicts(r, ex)) if (result.errors.length < 200) result.errors.push({ line: r.line, ...e }); }
  } catch (err) {
    if (!(err instanceof CsvError)) throw err; result = { total: 0, rows: [], errors: [{ line: 0, field: null, message: err.message }] };
  }
  const ok = result.errors.length === 0 && result.total > 0;
  const upd = await ImportJob.findOneAndUpdate({ _id: id, schoolId, status: { $in: ['uploaded', 'failed', 'ready'] } }, { $set: { status: ok ? 'ready' : 'failed', totalRows: result.total, errorCount: result.errors.length, rowErrors: result.errors, validatedAt: new Date(), failureReason: ok ? undefined : 'Validation found problems. Nothing was imported.' } }, { new: true });
  if (!upd) throw AppError.conflict('The import changed concurrently.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: 'imports.validate', resourceType: 'import', resourceId: id, changes: { rows: result.total, errors: result.errors.length } });
  return { data: { import: strip(upd.toObject()) } };
}
/**
 * Commit creates the records of a VALIDATED import. The job is claimed atomically, so two clicks cannot run it twice; records that
 * already exist (e.g. after an interrupted run) are counted as skipped rather than duplicated, so a retry is safe.
 */
export async function commitImport(schoolId, actorId, access, id, ctx) {
  const job = await mine(schoolId, actorId, id); const h = handlerFor(job.importType, access);
  const stale = job.status === 'processing' && job.startedAt && Date.now() - job.startedAt.getTime() > STALE_MS;
  if (job.status !== 'ready' && !stale) throw AppError.conflict(job.status === 'processing' ? 'This import is already running.' : 'Only a validated import can be committed.', 'INVALID_STATE_TRANSITION');
  const claimed = await ImportJob.findOneAndUpdate({ _id: id, schoolId, createdBy: actorId, $or: [{ status: 'ready' }, { status: 'processing', startedAt: { $lt: new Date(Date.now() - STALE_MS) } }] }, { $set: { status: 'processing', startedAt: new Date() } }, { new: true });
  if (!claimed) throw AppError.conflict('This import is already running.', 'VERSION_CONFLICT');
  let created = 0; let skipped = 0;
  try {
    const parsed = await load(job); const { rows, errors } = validateRows(h, parsed);
    if (errors.length) throw new Error('The file no longer validates');
    const prepared = h.prepare ? await h.prepare(schoolId, rows) : undefined;
    for (const r of rows) { const outcome = await h.create(schoolId, actorId, r, prepared); if (outcome === 'created') created += 1; else skipped += 1; }
  } catch (err) {
    await ImportJob.updateOne({ _id: id }, { $set: { status: 'failed', failureReason: `Stopped after ${created} created: ${String(err.message).slice(0, 200)}. Run validate and commit again; records already created are skipped.`, result: { created, skipped } } });
    await recordAudit(ctx, { schoolId, actorId, action: 'imports.commit', resourceType: 'import', resourceId: id, result: 'error', changes: { created, skipped } });
    throw AppError.conflict('The import stopped part-way. Records already created were kept; validate and commit again to finish (nothing will be duplicated).', 'IMPORT_INTERRUPTED');
  }
  const done = await ImportJob.findOneAndUpdate({ _id: id }, { $set: { status: 'completed', completedAt: new Date(), result: { created, skipped } } }, { new: true });
  await recordAudit(ctx, { schoolId, actorId, action: 'imports.commit', resourceType: 'import', resourceId: id, changes: { importType: job.importType, created, skipped } });
  return { data: { import: strip(done.toObject()) } };
}
export async function cancelImport(schoolId, actorId, id, ctx) {
  const j = await mine(schoolId, actorId, id);
  const upd = await ImportJob.findOneAndUpdate({ _id: id, status: { $in: ['uploaded', 'ready', 'failed'] } }, { $set: { status: 'cancelled' }, $unset: { storageKey: 1 } }, { new: true });
  if (!upd) throw AppError.conflict('A running or finished import cannot be cancelled.', 'INVALID_STATE_TRANSITION');
  await storage.remove(j.storageKey).catch(() => {}); await recordAudit(ctx, { schoolId, actorId, action: 'imports.cancel', resourceType: 'import', resourceId: id });
  return { data: { import: strip(upd.toObject()) } };
}
