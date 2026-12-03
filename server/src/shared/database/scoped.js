import { AppError } from '../errors/AppError.js';
import { parsePagination, pageMeta } from '../pagination/pagination.js';

export const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** List scoped to a school. Filter values come from strict Zod query schemas, never raw client objects. */
export async function listScoped(Model, schoolId, query, { filterFields = [], searchFields = [], sortFields = ['createdAt'], defaultSort = '-createdAt', extra = {}, select } = {}) {
  const p = parsePagination(query, { allowedSort: sortFields, defaultSort });
  const filter = { schoolId, ...extra };
  for (const f of filterFields) if (query[f] !== undefined) filter[f] = query[f];
  if (query.q && searchFields.length) {
    const rx = new RegExp(escapeRegex(String(query.q)), 'i');
    const search = { $or: searchFields.map((f) => ({ [f]: rx })) };
    filter.$and = [...(filter.$and ?? []), search]; // never overwrite a scope $or
  }
  const [items, total] = await Promise.all([
    Model.find(filter).select(select).sort(p.sort).skip(p.skip).limit(p.limit).lean(),
    Model.countDocuments(filter),
  ]);
  return { items, meta: pageMeta(p, total) };
}

export async function getOr404(Model, schoolId, id, label = 'Resource') {
  const doc = await Model.findOne({ _id: id, schoolId });
  if (!doc) throw AppError.notFound(`${label} not found.`);
  return doc;
}

/** Same-school reference check (rule 8): throws a validation error when the referenced record is missing or foreign. */
export async function assertSameSchoolRef(Model, schoolId, id, path, extra = {}) {
  const found = await Model.exists({ _id: id, schoolId, ...extra });
  if (!found) throw AppError.validation([{ location: 'body', path, message: 'Referenced record does not exist in this school' }]);
}

export const changedFields = (before, after, fields) =>
  Object.fromEntries(fields.filter((f) => JSON.stringify(before[f]) !== JSON.stringify(after[f])).map((f) => [f, { from: before[f] ?? null, to: after[f] ?? null }]));

export const pick = (obj, fields) => Object.fromEntries(fields.filter((f) => obj[f] !== undefined).map((f) => [f, obj[f]]));

/** Flattens a validated nested object into Mongo dotted $set paths (arrays are leaves). */
export function flattenForSet(obj, prefix = '') {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) Object.assign(out, flattenForSet(v, path));
    else out[path] = v;
  }
  return out;
}
