import { fail } from '../shared/utils/response.js';
import { logger } from '../config/logger.js';

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);
  if (err.isOperational) return fail(res, err.status, err.code, err.message, err.details);
  if (err.type === 'entity.parse.failed') return fail(res, 400, 'INVALID_JSON', 'Request body is not valid JSON.');
  if (err.type === 'entity.too.large') return fail(res, 413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds the size limit.');
  if (err.code === 'LIMIT_FILE_SIZE') return fail(res, 413, 'PAYLOAD_TOO_LARGE', 'Uploaded file exceeds the size limit.');
  if (err.name === 'MulterError') return fail(res, 400, 'BAD_REQUEST', 'Invalid upload.');
  if (err.name === 'CastError') return fail(res, 400, 'INVALID_ID', 'Identifier is not valid.');
  if (err.name === 'ValidationError' && err.errors) {
    return fail(res, 400, 'VALIDATION_ERROR', 'The request could not be validated.',
      Object.values(err.errors).map((e) => ({ location: 'body', path: e.path, message: e.message })));
  }
  if (err.name === 'VersionError') return fail(res, 409, 'VERSION_CONFLICT', 'The record was modified by someone else. Reload and retry.');
  if (err.code === 11000) return fail(res, 409, 'DUPLICATE_KEY', 'A record with the same unique value already exists.');
  (req.log ?? logger).error({ err }, 'Unhandled error');
  return fail(res, 500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
}
