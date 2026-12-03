import { randomUUID } from 'node:crypto';
import { logger } from '../config/logger.js';

const SAFE_ID = /^[A-Za-z0-9._-]{8,64}$/;

export function requestContext(req, res, next) {
  const incoming = req.headers['x-request-id'];
  req.id = typeof incoming === 'string' && SAFE_ID.test(incoming) ? incoming : randomUUID();
  res.locals.requestId = req.id;
  res.setHeader('X-Request-Id', req.id);
  req.log = logger.child({ requestId: req.id });
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    req.log.info({ method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode,
      durationMs: Number(process.hrtime.bigint() - started) / 1e6, userId: req.auth?.userId }, 'request');
  });
  next();
}

export const auditContext = (req) => ({ requestId: req.id, ip: req.ip });
