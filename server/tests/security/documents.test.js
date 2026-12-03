import { describe, it, expect, afterEach, afterAll, vi } from 'vitest';
import request from 'supertest';
import fs from 'node:fs';
import path from 'node:path';
import app from '../../src/app.js';
import { actAs, SOME_ID, SCHOOL } from '../helpers/actAs.js';
import { Student } from '../../src/modules/students/model.js';
import { Document } from '../../src/modules/documents/model.js';
import { AuditLog } from '../../src/modules/audit/model.js';
import { storage } from '../../src/modules/documents/storage.js';
import { signDownloadToken } from '../../src/modules/documents/rules.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';

afterEach(() => vi.restoreAllMocks());
afterAll(() => fs.rmSync('./.test-storage', { recursive: true, force: true }));
const api = (p) => `/api/v1${p}`;
const clerk = ROLE_TEMPLATES.find((r) => r.key === 'OFFICE_MANAGER').permissions;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

function stubOwner() {
  vi.spyOn(Student, 'exists').mockResolvedValue({ _id: SOME_ID });
  vi.spyOn(Document, 'countDocuments').mockResolvedValue(0);
  vi.spyOn(Document, 'create').mockImplementation(async (d) => ({ _id: SOME_ID, createdAt: new Date(), status: 'uploaded', rejectionReason: null, ...d }));
}
const upload = (token, buf, name = 'birth.pdf', category = 'birth_certificate') =>
  request(app).post(api(`/students/${SOME_ID}/documents`)).set('authorization', token).field('category', category).attach('file', buf, { filename: name });

describe('upload pipeline', () => {
  it('stores a valid PDF privately and never returns the storage key', async () => {
    const token = actAs(clerk); stubOwner();
    const res = await upload(token, PDF);
    expect(res.status).toBe(201);
    expect(res.body.data.document).toMatchObject({ category: 'birth_certificate', mimeType: 'application/pdf', status: 'uploaded' });
    expect(JSON.stringify(res.body)).not.toMatch(/storageKey|\.test-storage/);
    const created = Document.create.mock.calls[0][0];
    expect(created.storageKey).toMatch(new RegExp(`^${SCHOOL}/[0-9a-f-]{36}$`));
    expect((await storage.get(created.storageKey)).equals(PDF)).toBe(true);
    expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ action: 'documents.upload' }));
  });
  it('rejects executables/HTML disguised as PDF by sniffing content (415)', async () => {
    const token = actAs(clerk); stubOwner();
    for (const evil of [Buffer.from('MZ\x90\x00 evil'), Buffer.from('<script>alert(1)</script>')]) {
      const res = await upload(token, evil, 'resume.pdf');
      expect([res.status, res.body.error.code]).toEqual([415, 'UNSUPPORTED_FILE_TYPE']);
    }
    expect(Document.create).not.toHaveBeenCalled();
  });
  it('rejects oversize files (413) and missing files (400)', async () => {
    const token = actAs(clerk); stubOwner();
    const big = Buffer.concat([PDF, Buffer.alloc(1.2 * 1024 * 1024)]);
    expect((await upload(token, big)).status).toBe(413);
    const none = await request(app).post(api(`/students/${SOME_ID}/documents`)).set('authorization', actAs(clerk)).field('category', 'photo');
    expect([none.status, none.body.error.code]).toEqual([400, 'VALIDATION_ERROR']);
  });
  it('rejects unknown categories and restricted categories without the capability', async () => {
    stubOwner();
    expect((await upload(actAs(clerk), PDF, 'x.pdf', 'secret_stuff')).status).toBe(400);
    expect((await upload(actAs(clerk), PDF, 'x.pdf', 'medical')).status).toBe(403);
  });
  it('removes the stored blob if the database write fails (no orphans)', async () => {
    const token = actAs(clerk); stubOwner();
    Document.create.mockRejectedValue(new Error('db down'));
    const removeSpy = vi.spyOn(storage, 'remove');
    const res = await upload(token, PDF);
    expect(res.status).toBe(500);
    expect(removeSpy).toHaveBeenCalledTimes(1);
  });
  it('sanitises the stored file name', async () => {
    const token = actAs(clerk); stubOwner();
    await upload(token, PDF, '../../etc/passwd<script>.pdf');
    expect(Document.create.mock.calls[0][0].originalName).not.toMatch(/[\/<>]/);
  });
  it('does not allow uploads for a student in another scope/school (404 when owner missing)', async () => {
    const token = actAs(clerk); stubOwner(); Student.exists.mockResolvedValue(null);
    expect((await upload(token, PDF)).status).toBe(404);
  });
});

describe('storage adapter', () => {
  it('round-trips and blocks path traversal', async () => {
    const key = await storage.put(SCHOOL, Buffer.from('hello'));
    expect((await storage.get(key)).toString()).toBe('hello');
    await expect(storage.get('../../package.json')).rejects.toThrow();
    expect(fs.existsSync(path.resolve('./.test-storage', key))).toBe(true);
    await storage.remove(key);
    expect(fs.existsSync(path.resolve('./.test-storage', key))).toBe(false);
  });
});

describe('signed downloads', () => {
  it('issues a link only to holders of the read permission, and the link serves the file with safe headers', async () => {
    const key = await storage.put(SCHOOL, PDF);
    const doc = { _id: SOME_ID, ownerType: 'student', category: 'birth_certificate', restricted: false, mimeType: 'application/pdf', originalName: 'birth.pdf', storageKey: key };
    const chain = () => ({ select: async () => doc, then: undefined });
    vi.spyOn(Document, 'findOne').mockImplementation(() => chain());
    const denied = await request(app).post(api(`/documents/${SOME_ID}/download-link`)).set('authorization', actAs(['portal.parent.access']));
    expect(denied.status).toBe(403);
    const issued = await request(app).post(api(`/documents/${SOME_ID}/download-link`)).set('authorization', actAs(clerk));
    expect(issued.status).toBe(200);
    expect(issued.body.data.url).toMatch(/^\/api\/v1\/documents\/download\/.+\..+/);
    const dl = await request(app).get(issued.body.data.url).buffer().parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(dl.status).toBe(200);
    expect(dl.headers['content-disposition']).toMatch(/^attachment/);
    expect(dl.headers['x-content-type-options']).toBe('nosniff');
    expect(dl.headers['cache-control']).toMatch(/no-store/);
    expect(dl.body.equals(PDF)).toBe(true);
    await storage.remove(key);
  });
  it('rejects forged, expired and malformed tokens without touching the database', async () => {
    const spy = vi.spyOn(Document, 'findOne');
    const expired = signDownloadToken({ documentId: SOME_ID, schoolId: SCHOOL }, 30, Date.now() - 60_000).token;
    for (const t of [expired, 'abcdefghijk.lmnop', `${Buffer.from('{"d":"x","s":"y","e":99999999999999}').toString('base64url')}.AAAA`]) {
      const res = await request(app).get(api(`/documents/download/${t}`));
      expect([res.status, res.body.error.code]).toEqual([403, 'INVALID_DOWNLOAD_TOKEN']);
    }
    expect(spy).not.toHaveBeenCalled();
  });
  it('restricted documents cannot be linked by users lacking the restricted capability', async () => {
    const doc = { _id: SOME_ID, ownerType: 'student', category: 'medical', restricted: true };
    vi.spyOn(Document, 'findOne').mockImplementation(() => ({ select: async () => doc }));
    const res = await request(app).post(api(`/documents/${SOME_ID}/download-link`)).set('authorization', actAs([...clerk, 'student_documents.verify']));
    expect(res.status).toBe(403);
  });
});
