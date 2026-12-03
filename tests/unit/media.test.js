import { describe, it, expect, afterEach, vi } from 'vitest';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import request from 'supertest';
import sharp from 'sharp';
import app from '../../src/app.js';
import { actAs, SOME_ID } from '../helpers/actAs.js';
import { loadEnv } from '../../src/config/env.js';
import { cloudinaryConfig } from '../../src/config/cloudinary.js';
import { sign, createCloudinaryAdapter } from '../../src/modules/media/cloudinaryStorage.js';
import { createMediaStorage } from '../../src/modules/media/storage.js';
import { processImage, sniffImage, IMAGE_KINDS } from '../../src/modules/media/image.js';
import { checkVideoUrl } from '../../src/modules/media/service.js';
import { School } from '../../src/modules/schools/model.js';

afterEach(() => vi.restoreAllMocks());
const SECRET = 'test-api-secret-value'; const CFG = { cloud: 'democloud', key: '123456', secret: SECRET };
const jpeg = (w = 40, h = 30, extra = {}) => sharp({ create: { width: w, height: h, channels: 3, background: '#2255aa' } }).jpeg(extra).toBuffer();

describe('Cloudinary signing', () => {
  it('matches the example in Cloudinary\'s own documentation', () => {
    expect(sign({ timestamp: 1315060510, public_id: 'sample' }, 'abcd')).toBe('c3470533147774275dd37996cc4d0e68fd03cd4f');
  });
  it('sorts parameters, skips empty ones, and changes when any value or the secret changes', () => {
    const a = sign({ b: '2', a: '1', skipped: '' }, 's'); expect(a).toBe(sign({ a: '1', b: '2' }, 's'));
    expect(sign({ a: '1', b: '3' }, 's')).not.toBe(a); expect(sign({ a: '1', b: '2' }, 'other')).not.toBe(a);
  });
});

describe('Cloudinary adapter (requests are checked against a fake Cloudinary)', () => {
  const adapter = (fetchImpl) => createCloudinaryAdapter({ ...CFG, fetchImpl, now: () => 1700000000, uuid: () => 'fixed-uuid' });

  it('uploads as a PRIVATE (authenticated) picture with a correct signature, and returns a key that records where it lives', async () => {
    let seen;
    const f = vi.fn(async (url, init) => { seen = { url, form: init.body }; return new Response(JSON.stringify({ public_id: 'school-erp/s1/fixed-uuid', format: 'jpg' }), { status: 200 }); });
    const key = await adapter(f).put('s1', await jpeg());
    expect(key).toBe('cld:school-erp/s1/fixed-uuid:jpg');
    expect(seen.url).toBe('https://api.cloudinary.com/v1_1/democloud/image/upload');
    const g = (k) => seen.form.get(k);
    expect([g('type'), g('public_id'), g('api_key')]).toEqual(['authenticated', 'school-erp/s1/fixed-uuid', '123456']);
    expect(g('signature')).toBe(sign({ public_id: g('public_id'), timestamp: g('timestamp'), type: 'authenticated' }, SECRET));
    expect(JSON.stringify([...seen.form.keys()])).not.toContain('secret'); expect(g('file').type).toBe('image/jpeg');
  });
  it('refuses to store anything that is not a JPEG or PNG', async () => {
    await expect(adapter(vi.fn()).put('s1', Buffer.from('<html>not a picture</html>'))).rejects.toThrow(/JPEG and PNG/);
  });
  it('reports a failed or confused upload as 502 STORAGE_UNAVAILABLE, never leaking the secret or Cloudinary\'s reply', async () => {
    for (const f of [vi.fn(async () => new Response('{"error":{"message":"Invalid Signature secret=' + SECRET + '"}}', { status: 401 })), vi.fn(async () => new Response(JSON.stringify({ public_id: 'someone-elses' }), { status: 200 })), vi.fn(async () => { throw new Error('socket hang up ' + SECRET); })]) {
      const err = await adapter(f).put('s1', await jpeg()).catch((e) => e);
      expect([err.status, err.code]).toEqual([502, 'STORAGE_UNAVAILABLE']); expect(err.message).not.toContain(SECRET); expect(err.message).not.toMatch(/Signature|socket/);
    }
  });
  it('downloads with a signed request for the private picture and returns its bytes', async () => {
    const pic = await jpeg(); let url;
    const out = await adapter(vi.fn(async (u) => { url = new URL(u); return new Response(pic, { status: 200 }); })).get('cld:school-erp/s1/fixed-uuid:jpg');
    expect(out.equals(pic)).toBe(true);
    expect(url.origin + url.pathname).toBe('https://api.cloudinary.com/v1_1/democloud/image/download');
    const q = (k) => url.searchParams.get(k);
    expect([q('type'), q('format'), q('public_id')]).toEqual(['authenticated', 'jpg', 'school-erp/s1/fixed-uuid']);
    expect(q('signature')).toBe(sign({ public_id: q('public_id'), format: q('format'), type: q('type'), timestamp: q('timestamp') }, SECRET));
  });
  it('never relays something that is not a picture, maps 404 to not found, and rejects keys it did not make', async () => {
    await expect(adapter(vi.fn(async () => new Response('<script>alert(1)</script>', { status: 200 }))).get('cld:a/b:jpg')).rejects.toMatchObject({ status: 502 });
    await expect(adapter(vi.fn(async () => new Response('', { status: 404 }))).get('cld:a/b:jpg')).rejects.toMatchObject({ status: 404 });
    await expect(adapter(vi.fn()).get('../../etc/passwd')).rejects.toThrow(/Invalid storage key/);
    await expect(adapter(vi.fn()).get('cld:a/b:svg')).rejects.toThrow(/Invalid storage key/);
  });
  it('deletes with a signed destroy request and treats "already gone" as success', async () => {
    let form; const ok = vi.fn(async (u, init) => { form = init.body; return new Response('{"result":"ok"}', { status: 200 }); });
    await adapter(ok).remove('cld:school-erp/s1/fixed-uuid:png');
    expect(form.get('signature')).toBe(sign({ invalidate: 'true', public_id: 'school-erp/s1/fixed-uuid', timestamp: form.get('timestamp'), type: 'authenticated' }, SECRET));
    await expect(adapter(vi.fn(async () => new Response('{"result":"not found"}', { status: 200 }))).remove('cld:a/b:jpg')).resolves.toBeUndefined();
    await expect(adapter(vi.fn(async () => new Response('{"result":"error"}', { status: 200 }))).remove('cld:a/b:jpg')).rejects.toMatchObject({ status: 502 });
  });
});

describe('where a picture lives follows its key', () => {
  const fake = () => ({ put: vi.fn(async () => 'new-key'), get: vi.fn(async () => Buffer.from('x')), remove: vi.fn(async () => {}) });
  it('new pictures go to Cloudinary when it is configured; old local ones are still read and deleted locally', async () => {
    const cloud = fake(); const local = fake(); const s = createMediaStorage({ cloud, local });
    await s.put('s1', Buffer.from('b')); await s.get('s1/abc'); await s.get('cld:x/y:jpg'); await s.remove('s1/abc'); await s.remove('cld:x/y:jpg');
    expect([cloud.put.mock.calls.length, local.put.mock.calls.length]).toEqual([1, 0]);
    expect([cloud.get.mock.calls[0][0], local.get.mock.calls[0][0]]).toEqual(['cld:x/y:jpg', 's1/abc']); expect([cloud.remove.mock.calls[0][0], local.remove.mock.calls[0][0]]).toEqual(['cld:x/y:jpg', 's1/abc']);
  });
  it('without Cloudinary everything is local, and a Cloudinary key cannot be read by accident', async () => {
    const local = fake(); const s = createMediaStorage({ cloud: null, local });
    await s.put('s1', Buffer.from('b')); expect(local.put).toHaveBeenCalled();
    await expect(s.get('cld:x/y:jpg')).rejects.toThrow(/Cloudinary is not configured/);
  });
});

describe('configuration', () => {
  const base = { JWT_ACCESS_SECRET: 'x'.repeat(40), NODE_ENV: 'test' };
  it('Cloudinary can be chosen only when its credentials are present, and the error never prints them', () => {
    expect(() => loadEnv({ ...base, MEDIA_STORAGE: 'cloudinary', CLOUDINARY_CLOUD_NAME: 'c' })).toThrow(/cloudinary needs CLOUDINARY_CLOUD_NAME/);
    expect(() => loadEnv({ ...base, MEDIA_STORAGE: 'cloudinary', CLOUDINARY_CLOUD_NAME: 'c', CLOUDINARY_API_KEY: 'k', CLOUDINARY_API_SECRET: 'topsecretvalue' })).not.toThrow();
    try { loadEnv({ ...base, MEDIA_STORAGE: 'cloudinary', CLOUDINARY_API_SECRET: 'topsecretvalue' }); } catch (e) { expect(e.message).not.toContain('topsecretvalue'); }
    expect(loadEnv(base).MEDIA_STORAGE).toBe('local');
  });
  it('understands the single CLOUDINARY_URL that the Cloudinary dashboard shows', () => {
    expect(cloudinaryConfig({ CLOUDINARY_URL: 'cloudinary://111:sec%40ret@mycloud' })).toEqual({ cloud: 'mycloud', key: '111', secret: 'sec@ret' });
    expect(cloudinaryConfig({ CLOUDINARY_URL: 'https://111:x@mycloud' })).toBeNull(); expect(cloudinaryConfig({})).toBeNull();
    expect(() => loadEnv({ ...base, MEDIA_STORAGE: 'cloudinary', CLOUDINARY_URL: 'cloudinary://111:sec@mycloud' })).not.toThrow();
  });
});

describe('picture processing: what is stored is never the uploaded file', () => {
  it('removes EXIF data such as GPS coordinates, applies the camera rotation, and shrinks big photos', async () => {
    const withGps = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#aa3322' } }).withExif({ IFD0: { Copyright: 'someone' }, GPS: { GPSLatitudeRef: 'N', GPSLatitude: '22/1 43/1 0/1' } }).jpeg().toBuffer();
    expect((await sharp(withGps).metadata()).exif).toBeDefined(); // the upload really carries metadata
    const out = await processImage({ buffer: withGps }, 'student');
    const meta = await sharp(out.buffer).metadata();
    expect(meta.exif).toBeUndefined(); expect(out.mimeType).toBe('image/jpeg'); expect(Math.max(meta.width, meta.height)).toBeLessThanOrEqual(IMAGE_KINDS.student.maxSide);
    expect(out.buffer.length).toBeLessThan(withGps.length);
    const rotated = await sharp({ create: { width: 200, height: 100, channels: 3, background: '#fff' } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const r = await processImage({ buffer: rotated }, 'student'); expect([r.width, r.height]).toEqual([100, 200]);
  });
  it('a logo keeps its PNG transparency; a student photo uploaded as PNG becomes a JPEG', async () => {
    const png = await sharp({ create: { width: 100, height: 100, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const logo = await processImage({ buffer: png }, 'logo'); expect(logo.mimeType).toBe('image/png'); expect((await sharp(logo.buffer).metadata()).hasAlpha).toBe(true);
    expect((await processImage({ buffer: png }, 'student')).mimeType).toBe('image/jpeg');
  });
  it('refuses files that are not JPEG or PNG whatever they are called, including SVG and HTML, and anything hidden after a real picture is dropped', async () => {
    for (const bad of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), Buffer.from('<html><script>x</script></html>'), Buffer.from('GIF89a......'), Buffer.from('%PDF-1.7 ......')]) {
      await expect(processImage({ buffer: bad, originalname: 'photo.jpg', mimetype: 'image/jpeg' }, 'gallery')).rejects.toMatchObject({ status: 415, code: 'UNSUPPORTED_FILE_TYPE' });
    }
    const polyglot = Buffer.concat([await jpeg(), Buffer.from('<script>alert("hidden")</script>')]);
    const out = await processImage({ buffer: polyglot }, 'gallery'); expect(out.buffer.includes(Buffer.from('<script>'))).toBe(false);
  });
  it('reports a corrupt picture as 422, a missing one as 400 and an over-size one as 413', async () => {
    const cut = (await jpeg(400, 400)).subarray(0, 300);
    await expect(processImage({ buffer: cut }, 'student')).rejects.toMatchObject({ status: 422, code: 'INVALID_IMAGE' });
    await expect(processImage(undefined, 'student')).rejects.toMatchObject({ status: 400 });
    await expect(processImage({ buffer: Buffer.alloc(IMAGE_KINDS.logo.maxUploadBytes + 1, 1) }, 'logo')).rejects.toMatchObject({ status: 413 });
  });
  it('refuses a "decompression bomb": a tiny file that claims to be 40000 x 40000 pixels', async () => {
    const chunk = (type, data) => { const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([t, data])) >>> 0); return Buffer.concat([len, t, data, crc]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(40000, 0); ihdr.writeUInt32BE(40000, 4); ihdr[8] = 8; ihdr[9] = 2;
    const bomb = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.alloc(10))), chunk('IEND', Buffer.alloc(0))]);
    expect(sniffImage(bomb)).toBe('image/png'); await expect(processImage({ buffer: bomb }, 'logo')).rejects.toMatchObject({ status: 422 });
  });
});

describe('gallery video links', () => {
  it.each(['https://www.youtube.com/watch?v=abc123', 'https://youtu.be/abc123', 'https://vimeo.com/12345', 'https://player.vimeo.com/video/12345'])('accepts %s', (u) => expect(checkVideoUrl(u)).toBeTruthy());
  it.each(['http://www.youtube.com/watch?v=abc', 'javascript:alert(1)', 'data:text/html,<script>', 'https://youtube.com.evil.com/x', 'https://evil.com/?u=youtube.com', 'https://user:pw@www.youtube.com/x', 'https://notyoutube.com/x', 'ftp://vimeo.com/x', 'not a url', ''])('rejects %s', (u) => expect(checkVideoUrl(u)).toBeNull());
});

describe('who may touch pictures', () => {
  const get = (path, token) => request(app).get(`/api/v1${path}`).set('authorization', token);
  const send = (method, path, token, body) => request(app)[method](`/api/v1${path}`).set('authorization', token).send(body);
  it.each([['put', '/school/logo'], ['delete', '/school/logo'], ['post', '/school/gallery'], ['post', '/school/gallery/videos'], ['delete', `/school/gallery/${SOME_ID}`]])('%s %s needs schools.update, so reading rights are not enough', async (m, path) => {
    const res = await send(m, path, actAs(['schools.read', 'students.update', 'students.read']), m === 'post' ? { url: 'https://youtu.be/abc' } : undefined);
    expect([res.status, res.body.error?.code]).toEqual([403, 'FORBIDDEN']);
  });
  it('the gallery and logo can be viewed only with schools.read', async () => {
    for (const p of ['/school/logo', '/school/gallery', `/school/gallery/${SOME_ID}/file`]) expect((await get(p, actAs(['students.read']))).status).toBe(403);
  });
  it.each([['put', `/students/${SOME_ID}/photo`, 'students.update'], ['delete', `/students/${SOME_ID}/photo`, 'students.update'], ['get', `/students/${SOME_ID}/photo`, 'students.read']])('%s %s needs %s', async (m, path, needed) => {
    const others = ['students.read', 'students.update', 'schools.update', 'schools.read'].filter((p) => p !== needed);
    const res = await send(m, path, actAs(others)); expect([res.status, res.body.error?.code]).toEqual([403, 'FORBIDDEN']);
  });
  it('the portals only serve photos to verified parents and the student themselves', async () => {
    expect((await get(`/portal/parent/children/${SOME_ID}/photo`, actAs(['students.read', 'schools.read']))).status).toBe(403);
    expect((await get('/portal/student/photo', actAs(['students.read']))).status).toBe(403);
  });
  it('the public logo needs no sign-in, validates the school code, and hides unknown schools', async () => {
    expect((await request(app).get('/api/v1/public/school-logo/..%2F..%2Fetc')).status).toBe(400);
    expect((await request(app).get('/api/v1/public/school-logo/x')).status).toBe(400);
    vi.spyOn(School, 'findOne').mockReturnValue({ select: () => ({ lean: async () => null }) });
    const res = await request(app).get('/api/v1/public/school-logo/nosuchschool'); expect([res.status, res.body.error?.code]).toEqual([404, 'NOT_FOUND']);
  });
});
