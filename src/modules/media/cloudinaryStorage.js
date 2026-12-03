import crypto from 'node:crypto';
import { AppError } from '../../shared/errors/AppError.js';
import { logger } from '../../config/logger.js';
import { sniffImage } from './image.js';

/**
 * Cloudinary as the picture store. Everything is uploaded with type "authenticated": Cloudinary will not hand such a picture to anyone without a
 * signed request, so there is NO public link to a student's photo. Pictures are only ever delivered by this API after its own permission checks.
 * Talks to Cloudinary's REST API directly (signed requests) so no SDK is needed.
 */
const SIGNED_TYPE = 'authenticated';
const TIMEOUT_MS = 15_000; const MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024;
const sha1 = (s) => crypto.createHash('sha1').update(s).digest('hex');

/** Cloudinary's rule: sort the parameters by name, join as name=value with &, append the API secret, SHA-1. file, api_key, resource_type and cloud_name are never signed. */
export function sign(params, secret) {
  const base = Object.keys(params).filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '').sort().map((k) => `${k}=${params[k]}`).join('&');
  return sha1(`${base}${secret}`);
}
const unavailable = (what, detail) => { logger.warn({ what, detail }, 'Cloudinary request failed'); return new AppError(502, 'STORAGE_UNAVAILABLE', 'Picture storage is temporarily unavailable. Please try again.'); };
const parseKey = (key) => { const m = /^cld:(.+):(jpg|png)$/.exec(key); if (!m) throw new Error('Invalid storage key'); return { publicId: m[1], format: m[2] }; };

export function createCloudinaryAdapter({ cloud, key: apiKey, secret, fetchImpl = fetch, now = () => Math.floor(Date.now() / 1000), uuid = () => crypto.randomUUID() }) {
  const base = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloud)}/image`;
  const call = async (what, url, init) => {
    let res;
    try { res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) }); } catch (err) { throw unavailable(what, err.name); }
    return res;
  };
  return {
    async put(schoolId, buffer) {
      const mime = sniffImage(buffer); if (!mime) throw new Error('Only JPEG and PNG pictures can be stored');
      const format = mime === 'image/png' ? 'png' : 'jpg'; const publicId = `school-erp/${schoolId}/${uuid()}`; const timestamp = now();
      const signed = { public_id: publicId, timestamp, type: SIGNED_TYPE };
      const form = new FormData();
      form.set('file', new Blob([buffer], { type: mime }), `upload.${format}`); form.set('api_key', apiKey); form.set('signature', sign(signed, secret));
      for (const [k, v] of Object.entries(signed)) form.set(k, String(v));
      const res = await call('upload', `${base}/upload`, { method: 'POST', body: form });
      if (!res.ok) throw unavailable('upload', res.status);
      const body = await res.json().catch(() => ({}));
      if (body.public_id !== publicId) throw unavailable('upload', 'unexpected response');
      return `cld:${publicId}:${format}`;
    },
    async get(storedKey) {
      const { publicId, format } = parseKey(storedKey);
      const params = { public_id: publicId, format, type: SIGNED_TYPE, timestamp: now() };
      const qs = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])), api_key: apiKey, signature: sign(params, secret) });
      const res = await call('download', `${base}/download?${qs}`, { method: 'GET' });
      if (res.status === 404) throw AppError.notFound('Picture not found.');
      if (!res.ok) throw unavailable('download', res.status);
      if (Number(res.headers.get('content-length') ?? 0) > MAX_DOWNLOAD_BYTES) throw unavailable('download', 'too large');
      const out = Buffer.from(await res.arrayBuffer());
      if (out.length > MAX_DOWNLOAD_BYTES || !sniffImage(out)) throw unavailable('download', 'not a picture'); // never relay something that is not the picture we stored
      return out;
    },
    async remove(storedKey) {
      const { publicId } = parseKey(storedKey);
      const signed = { invalidate: 'true', public_id: publicId, timestamp: now(), type: SIGNED_TYPE };
      const form = new FormData(); form.set('api_key', apiKey); form.set('signature', sign(signed, secret));
      for (const [k, v] of Object.entries(signed)) form.set(k, String(v));
      const res = await call('destroy', `${base}/destroy`, { method: 'POST', body: form });
      if (!res.ok) throw unavailable('destroy', res.status);
      const body = await res.json().catch(() => ({}));
      if (body.result !== 'ok' && body.result !== 'not found') throw unavailable('destroy', body.result);
    },
  };
}
