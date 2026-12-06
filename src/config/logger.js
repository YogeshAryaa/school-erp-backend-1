import pino from 'pino';
import { env } from './env.js';

export const logger = pino({
  level: env.NODE_ENV === 'test' ? 'silent' : env.LOG_LEVEL,
  redact: {
    paths: [
      'req.headers.authorization', 'req.headers.cookie', '*.password', '*.newPassword', '*.currentPassword',
      '*.passwordHash', '*.token', '*.refreshToken', '*.accessToken',
    ],
    censor: '[REDACTED]',
  },
});
