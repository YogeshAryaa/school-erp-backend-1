import { AppError } from '../errors/AppError.js';

/** Parses page/limit/sort from a query. Sort fields must be on the allowlist (prefix '-' for descending). */
export function parsePagination(query = {}, { allowedSort = ['createdAt'], defaultSort = '-createdAt', maxLimit = 100, defaultLimit = 20 } = {}) {
  const page = Math.max(1, Number.parseInt(query.page ?? '1', 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, Number.parseInt(query.limit ?? String(defaultLimit), 10) || defaultLimit));
  const raw = String(query.sort ?? defaultSort);
  const field = raw.replace(/^-/, '');
  if (!allowedSort.includes(field)) throw AppError.validation([{ location: 'query', path: 'sort', message: `Sort must be one of: ${allowedSort.join(', ')}` }]);
  return { page, limit, skip: (page - 1) * limit, sort: { [field]: raw.startsWith('-') ? -1 : 1 } };
}

export const pageMeta = (p, total) => ({ page: p.page, limit: p.limit, total, totalPages: Math.ceil(total / p.limit) });
