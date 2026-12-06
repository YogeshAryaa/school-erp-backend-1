import { env } from './env.js';

export const refreshCookieName = 'erp_refresh';

export const refreshCookieOptions = () => ({
  httpOnly: true,
  secure: env.cookieSecure,
  sameSite: 'strict',
  path: '/api/v1/auth',
  maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
});

export const isAllowedOrigin = (origin) => !origin || env.corsOrigins.includes(origin);
