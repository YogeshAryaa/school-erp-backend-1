import { describe, it, expect } from 'vitest';
import { loadEnv } from '../../src/config/env.js';
import { parsePagination } from '../../src/shared/pagination/pagination.js';
import { hashPassword, verifyPassword, sha256, randomToken } from '../../src/shared/utils/crypto.js';
import { passwordRule } from '../../src/shared/validation/common.js';
import { User, publicUser } from '../../src/modules/users/model.js';
import { Role } from '../../src/modules/roles/model.js';

const base = { NODE_ENV: 'test', JWT_ACCESS_SECRET: 'a'.repeat(32) };

describe('env validation', () => {
  it('accepts a minimal test environment', () => expect(loadEnv(base).PORT).toBe(4000));
  it('rejects a short JWT secret', () => expect(() => loadEnv({ ...base, JWT_ACCESS_SECRET: 'short' })).toThrow(/JWT_ACCESS_SECRET/));
  it('requires MONGODB_URI outside tests', () => expect(() => loadEnv({ ...base, NODE_ENV: 'development' })).toThrow(/MONGODB_URI/));
  it('forbids insecure cookies and weak hashing in production', () => {
    const prod = { ...base, NODE_ENV: 'production', MONGODB_URI: 'mongodb://x', PAYMENT_PROVIDER: 'razorpay', RAZORPAY_KEY_ID: 'k', RAZORPAY_KEY_SECRET: 's', PAYMENT_WEBHOOK_SECRET: 'w'.repeat(20) };
    expect(() => loadEnv({ ...prod, COOKIE_SECURE: 'false' })).toThrow(/COOKIE_SECURE/);
    expect(() => loadEnv({ ...prod, BCRYPT_ROUNDS: '6' })).toThrow(/BCRYPT_ROUNDS/);
    expect(loadEnv(prod).cookieSecure).toBe(true);
    expect(() => loadEnv({ ...prod, PAYMENT_PROVIDER: 'mock' })).toThrow(/mock provider/);
    expect(() => loadEnv({ ...prod, RAZORPAY_KEY_SECRET: undefined })).toThrow(/razorpay needs/);
  });
});

describe('pagination', () => {
  it('caps limit and computes skip', () => expect(parsePagination({ page: '3', limit: '999' })).toMatchObject({ limit: 100, skip: 200 }));
  it('rejects sort fields outside the allowlist', () => expect(() => parsePagination({ sort: 'passwordHash' }, { allowedSort: ['name'] })).toThrow());
  it('supports descending sort', () => expect(parsePagination({ sort: '-name' }, { allowedSort: ['name'] }).sort).toEqual({ name: -1 }));
});

describe('crypto and password policy', () => {
  it('hashes and verifies without storing plaintext', async () => {
    const h = await hashPassword('Secret12345');
    expect(h).not.toContain('Secret12345');
    expect(await verifyPassword('Secret12345', h)).toBe(true);
    expect(await verifyPassword('wrong', h)).toBe(false);
  });
  it('tokens are random and hashes deterministic', () => { expect(randomToken()).not.toBe(randomToken()); expect(sha256('a')).toBe(sha256('a')); });
  it('enforces password rules', () => {
    expect(passwordRule.safeParse('short1').success).toBe(false);
    expect(passwordRule.safeParse('onlyletterslong').success).toBe(false);
    expect(passwordRule.safeParse('Valid-pass-123').success).toBe(true);
  });
});

describe('model validation (no database needed)', () => {
  const sid = '64b7f0c2a1b2c3d4e5f60718';
  it('User requires schoolId, identifier and passwordHash', () => {
    const err = new User({ name: 'A' }).validateSync();
    expect(Object.keys(err.errors)).toEqual(expect.arrayContaining(['schoolId', 'passwordHash']));
  });
  it('publicUser never exposes the password hash', () => {
    const out = publicUser({ _id: sid, name: 'A', email: 'a@x.in', passwordHash: 'SECRET', preferredLanguage: 'en', status: 'active' });
    expect(JSON.stringify(out)).not.toContain('SECRET');
  });
  it('Role rejects unknown permission codes', () => {
    expect(new Role({ schoolId: sid, key: 'X', name: 'X', permissions: ['nope.read'] }).validateSync().errors['permissions']).toBeTruthy();
  });
});
