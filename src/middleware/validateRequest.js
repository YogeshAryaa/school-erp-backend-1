import { AppError } from '../shared/errors/AppError.js';

/** validateRequest({ params, query, body }) with Zod schemas. Schemas should be .strict() to block mass assignment. */
export const validateRequest = (schemas) => (req, res, next) => {
  const details = [];
  for (const part of ['params', 'query', 'body']) {
    if (!schemas[part]) continue;
    const parsed = schemas[part].safeParse(req[part] ?? {});
    if (parsed.success) req[part] = parsed.data;
    else details.push(...parsed.error.issues.map((i) => ({ location: part, path: i.path.join('.'), message: i.message })));
  }
  return details.length ? next(AppError.validation(details)) : next();
};
