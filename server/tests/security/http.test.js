import { describe, it, expect } from 'vitest';
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';
import app from '../../src/app.js';
import { createLimiter } from '../../src/middleware/rateLimiter.js';
import { errorHandler } from '../../src/middleware/errorHandler.js';

const api = (p) => `/api/v1${p}`;

describe('conventions', () => {
  it('health returns the success envelope with a request id', async () => {
    const res = await request(app).get(api('/health'));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, data: { status: 'ok' } });
    expect(res.body.meta.requestId).toBe(res.headers['x-request-id']);
  });
  it('honours a safe incoming request id and rejects an unsafe one', async () => {
    expect((await request(app).get(api('/health')).set('x-request-id', 'client-req-12345')).body.meta.requestId).toBe('client-req-12345');
    expect((await request(app).get(api('/health')).set('x-request-id', 'bad id with spaces')).body.meta.requestId).not.toContain('bad');
  });
  it('readiness is 503 without a database', async () => {
    const res = await request(app).get(api('/health/ready'));
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
  });
  it('unknown routes use the error envelope', async () => {
    const res = await request(app).get(api('/nope'));
    expect(res.status).toBe(404);
    expect(res.body).toMatchObject({ success: false, error: { code: 'NOT_FOUND' } });
  });
  it('malformed JSON gives 400 INVALID_JSON; oversized body gives 413', async () => {
    const bad = await request(app).post(api('/auth/login')).set('content-type', 'application/json').send('{oops');
    expect([bad.status, bad.body.error.code]).toEqual([400, 'INVALID_JSON']);
    const big = await request(app).post(api('/auth/login')).send({ identifier: 'a', password: 'x'.repeat(200 * 1024) });
    expect(big.status).toBe(413);
  });
  it('sets secure headers and hides x-powered-by', async () => {
    const res = await request(app).get(api('/health'));
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
  it('CORS only allows configured origins', async () => {
    const good = await request(app).get(api('/health')).set('origin', 'http://localhost:5173');
    const evil = await request(app).get(api('/health')).set('origin', 'https://evil.example');
    expect(good.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();
  });
  it('refresh rejects disallowed Origin (CSRF layer)', async () => {
    const res = await request(app).post(api('/auth/refresh')).set('origin', 'https://evil.example');
    expect(res.status).toBe(403);
  });
});

describe('input hardening on login', () => {
  const post = (body) => request(app).post(api('/auth/login')).send(body);
  it('rejects operator-injection objects', async () => {
    const res = await post({ identifier: { $ne: null }, password: { $ne: null } });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
  it('rejects mass-assignment of unknown fields', async () => {
    const res = await post({ identifier: 'a@b.in', password: 'x', role: 'SCHOOL_ADMIN', schoolId: 'abc' });
    expect(res.status).toBe(400);
  });
  it('rejects missing fields with details', async () => {
    const res = await post({});
    expect(res.body.error.details.length).toBeGreaterThan(0);
  });
});

describe('every private route requires authentication (deny by default)', () => {
  const id = '64b7f0c2a1b2c3d4e5f60718';
  const cases = [
    ['get', '/auth/me'], ['patch', '/auth/me'], ['get', '/auth/me/permissions'], ['get', '/auth/me/navigation'], ['get', '/auth/sessions'],
    ['post', '/auth/logout'], ['post', '/auth/logout-all'], ['post', '/auth/change-password'],
    ['get', '/roles'], ['put', `/roles/${id}/permissions`], ['get', '/permissions'],
    ['post', `/users/${id}/role-assignments`], ['delete', `/users/${id}/role-assignments/${id}`],
  ];
  it.each(cases)('%s %s -> 401', async (method, path) => {
    const res = await request(app)[method](api(path)).send({});
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });
  it('rejects garbage, wrong-secret and expired tokens', async () => {
    const mk = (secret, opts) => jwt.sign({ sid: id, sch: id }, secret, { subject: id, issuer: 'school-erp', ...opts });
    for (const t of ['garbage', mk('wrong-secret-wrong-secret-wrong-secret-1', { expiresIn: '5m' }), mk('test-secret-test-secret-test-secret-123', { expiresIn: -10 })]) {
      const res = await request(app).get(api('/auth/me')).set('authorization', `Bearer ${t}`);
      expect([res.status, res.body.error.code]).toEqual([401, 'TOKEN_INVALID']);
    }
  });
  it('rejects alg=none tokens', async () => {
    const none = `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${Buffer.from(JSON.stringify({ sub: id, sid: id, sch: id, iss: 'school-erp' })).toString('base64url')}.`;
    expect((await request(app).get(api('/auth/me')).set('authorization', `Bearer ${none}`)).status).toBe(401);
  });
});

describe('rate limiting', () => {
  it('returns 429 in the error envelope after the limit', async () => {
    const mini = express();
    mini.use(createLimiter({ windowMs: 60000, max: 3 }));
    mini.post('/x', (req, res) => res.json({ ok: true }));
    mini.use(errorHandler);
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await request(mini).post('/x')).status);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
    const last = await request(mini).post('/x');
    expect(last.body.error.code).toBe('RATE_LIMITED');
  });
});
