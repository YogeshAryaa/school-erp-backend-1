import fs from 'node:fs';
import { z } from 'zod';
import { cloudinaryConfig } from './cloudinary.js';

// Local runs: read server/.env if it exists (Node 20.12+). Variables already set in the environment always win, and tests never read it.
if (process.env.NODE_ENV !== 'test' && typeof process.loadEnvFile === 'function' && fs.existsSync('.env')) {
  try { process.loadEnvFile('.env'); } catch (e) { console.error(`Could not read .env: ${e.message}`); }
}

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  MONGODB_URI: z.string().min(1).optional(),
  JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters'),
  ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().min(1).max(60).default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(14),
  RESET_TOKEN_TTL_MIN: z.coerce.number().int().min(5).max(120).default(30),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  LOGIN_MAX_FAILED: z.coerce.number().int().min(3).max(20).default(5),
  LOCKOUT_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(10),
  GLOBAL_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  COOKIE_SECURE: z.enum(['true', 'false']).optional(),
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  DEFAULT_SCHOOL_CODE: z.string().min(1).default('demo'),
  SMS_PROVIDER: z.enum(['log']).default('log'),
  JOBS_ENABLED: z.enum(['true', 'false']).default('false'),
  JOBS_INTERVAL_SEC: z.coerce.number().int().min(15).max(3600).default(60),
  MAIL_PROVIDER: z.enum(['log', 'smtp']).default('log'),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM: z.string().optional(),
  PAYMENT_PROVIDER: z.enum(['mock', 'razorpay']).default('mock'),
  PAYMENT_WEBHOOK_SECRET: z.string().min(16).optional(),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  STORAGE_DIR: z.string().default('./storage-private'),
  MEDIA_STORAGE: z.enum(['local', 'cloudinary']).default('local'),
  CLOUDINARY_CLOUD_NAME: z.string().optional(), CLOUDINARY_API_KEY: z.string().optional(), CLOUDINARY_API_SECRET: z.string().optional(), CLOUDINARY_URL: z.string().optional(),
  DOC_MAX_MB: z.coerce.number().min(1).max(25).default(5),
  DOWNLOAD_URL_SECRET: z.string().min(32).optional(),
  DOWNLOAD_LINK_TTL_SEC: z.coerce.number().int().min(30).max(3600).default(300),
  APP_BASE_URL: z.string().url().default('http://localhost:5173'),
}).superRefine((v, ctx) => {
  if (v.NODE_ENV !== 'test' && !v.MONGODB_URI) {
    ctx.addIssue({ code: 'custom', path: ['MONGODB_URI'], message: 'is required' });
  }
  if (v.NODE_ENV === 'production' && v.COOKIE_SECURE === 'false') {
    ctx.addIssue({ code: 'custom', path: ['COOKIE_SECURE'], message: 'must not be false in production' });
  }
  if (v.PAYMENT_PROVIDER === 'razorpay' && !(v.RAZORPAY_KEY_ID && v.RAZORPAY_KEY_SECRET && v.PAYMENT_WEBHOOK_SECRET)) {
    ctx.addIssue({ code: 'custom', path: ['PAYMENT_PROVIDER'], message: 'razorpay needs RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and PAYMENT_WEBHOOK_SECRET' });
  }
  if (v.MEDIA_STORAGE === 'cloudinary' && !cloudinaryConfig(v)) {
    ctx.addIssue({ code: 'custom', path: ['MEDIA_STORAGE'], message: 'cloudinary needs CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET (or CLOUDINARY_URL)' });
  }
  if (v.NODE_ENV === 'production' && v.PAYMENT_PROVIDER === 'mock') {
    ctx.addIssue({ code: 'custom', path: ['PAYMENT_PROVIDER'], message: 'the mock provider is not allowed in production' });
  }
  if (v.NODE_ENV === 'production' && v.BCRYPT_ROUNDS < 10) {
    ctx.addIssue({ code: 'custom', path: ['BCRYPT_ROUNDS'], message: 'must be >= 10 in production' });
  }
  if (v.MAIL_PROVIDER === 'smtp' && !(v.SMTP_HOST && v.SMTP_USER && v.SMTP_PASSWORD && v.MAIL_FROM)) {
    ctx.addIssue({ code: 'custom', path: ['MAIL_PROVIDER'], message: 'smtp needs SMTP_HOST, SMTP_USER, SMTP_PASSWORD and MAIL_FROM' });
  }
});

export function loadEnv(source = process.env) {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${msg}`);
  }
  const v = parsed.data;
  return Object.freeze({
    ...v,
    isProd: v.NODE_ENV === 'production',
    corsOrigins: v.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    jobsEnabled: v.JOBS_ENABLED === 'true',
    cookieSecure: v.COOKIE_SECURE ? v.COOKIE_SECURE === 'true' : ['staging', 'production'].includes(v.NODE_ENV),
  });
}

export const env = loadEnv();
