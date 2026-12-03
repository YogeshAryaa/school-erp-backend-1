import mongoose from 'mongoose';
import { AppError } from '../errors/AppError.js';
import { sha256 } from '../utils/crypto.js';

const schema = new mongoose.Schema({
  schoolId: { type: mongoose.Schema.Types.ObjectId, required: true }, scope: { type: String, required: true }, key: { type: String, required: true },
  requestHash: { type: String, required: true }, status: { type: String, enum: ['in_progress', 'completed'], default: 'in_progress' },
  response: mongoose.Schema.Types.Mixed, createdAt: { type: Date, default: Date.now },
});
schema.index({ schoolId: 1, scope: 1, key: 1 }, { unique: true });
schema.index({ createdAt: 1 }, { expireAfterSeconds: 7 * 24 * 3600 });
export const IdempotencyRecord = mongoose.models.IdempotencyRecord || mongoose.model('IdempotencyRecord', schema);

export const KEY_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
export const stableStringify = (v) => JSON.stringify(v, (_, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));

export function requireIdempotencyKey(headers) {
  const key = headers['idempotency-key'];
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) throw AppError.validation([{ location: 'header', path: 'Idempotency-Key', message: 'Required: 8-64 chars of letters, digits, - or _' }]);
  return key;
}

/**
 * Runs fn once per (school, scope, key). Same key + same payload replays the stored response; same key + different payload
 * is rejected (422); a concurrent duplicate gets 409 while the first is running. A failed attempt releases the key for retry.
 */
export async function withIdempotency({ schoolId, scope, key, payload }, fn) {
  const requestHash = sha256(stableStringify(payload));
  try {
    await IdempotencyRecord.create({ schoolId, scope, key, requestHash });
  } catch (err) {
    if (err.code !== 11000) throw err;
    const rec = await IdempotencyRecord.findOne({ schoolId, scope, key }).lean();
    if (!rec) throw AppError.conflict('Please retry.', 'REQUEST_IN_PROGRESS');
    if (rec.requestHash !== requestHash) throw new AppError(422, 'IDEMPOTENCY_KEY_REUSED', 'This Idempotency-Key was already used with a different request.');
    if (rec.status !== 'completed') throw AppError.conflict('The original request is still being processed.', 'REQUEST_IN_PROGRESS');
    return { replayed: true, response: rec.response };
  }
  try {
    const response = await fn();
    await IdempotencyRecord.updateOne({ schoolId, scope, key }, { $set: { status: 'completed', response } });
    return { replayed: false, response };
  } catch (err) {
    await IdempotencyRecord.deleteOne({ schoolId, scope, key, status: 'in_progress' });
    throw err;
  }
}
