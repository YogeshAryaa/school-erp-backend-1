// REQUIRES a real MongoDB: TEST_MONGODB_URI=mongodb://localhost:27017/erp_test npm test
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import sharp from 'sharp';
import app from '../../src/app.js';
import { School } from '../../src/modules/schools/model.js';
import { User } from '../../src/modules/users/model.js';
import { Role } from '../../src/modules/roles/model.js';
import { RoleAssignment } from '../../src/modules/roles/assignment.model.js';
import { Student } from '../../src/modules/students/model.js';
import { Guardian, StudentGuardian } from '../../src/modules/guardians/model.js';
import { MediaAsset } from '../../src/modules/media/model.js';
import { mediaStorage } from '../../src/modules/media/storage.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
import { hashPassword } from '../../src/shared/utils/crypto.js';

const URI = process.env.TEST_MONGODB_URI; const PW = 'Correct-horse-9'; const api = (p) => `/api/v1${p}`;
const pic = (w, h, fmt = 'jpeg') => sharp({ create: { width: w, height: h, channels: 4, background: { r: 30, g: 90, b: 160, alpha: 1 } } })[fmt]().toBuffer();

describe.skipIf(!URI)('Pictures against MongoDB', () => {
  let school, other, kid, otherKid, archivedKid, studentKid; const tok = {};
  const as = (t) => ({
    get: (p) => request(app).get(api(p)).set('authorization', t), del: (p) => request(app).delete(api(p)).set('authorization', t), json: (p, b) => request(app).post(api(p)).set('authorization', t).send(b),
    upload: (method, p, buf, name = 'x.jpg', fields = {}) => { let r = request(app)[method](api(p)).set('authorization', t); for (const [k, v] of Object.entries(fields)) r = r.field(k, v); return r.attach('file', buf, { filename: name, contentType: 'image/jpeg' }); },
  });
  const login = async (email, code = 'alpha') => `Bearer ${(await request(app).post(api('/auth/login')).send({ identifier: email, password: PW, schoolCode: code })).body.data.accessToken}`;
  const blobExists = async (key) => { try { await mediaStorage.get(key); return true; } catch { return false; } };

  beforeAll(async () => {
    await mongoose.connect(URI); await mongoose.connection.dropDatabase();
    await Promise.all(Object.values(mongoose.models).map((m) => m.syncIndexes()));
    const mkSchool = async (code) => { const s = await School.create({ name: code, code }); const roles = {}; for (const t of ROLE_TEMPLATES) roles[t.key] = await Role.create({ schoolId: s._id, key: t.key, name: t.name, defaultScope: t.defaultScope, permissions: t.permissions }); return { s, roles }; };
    const A = await mkSchool('alpha'); const B = await mkSchool('beta'); school = A.s; other = B.s;
    const mk = async (S, email, key) => { const u = await User.create({ schoolId: S.s._id, name: email, email, passwordHash: await hashPassword(PW) }); await RoleAssignment.create({ schoolId: S.s._id, userId: u._id, roleId: S.roles[key]._id, scope: { type: ROLE_TEMPLATES.find((t) => t.key === key).defaultScope }, grantedBy: u._id }); return u; };
    await mk(A, 'admin@alpha.in', 'SCHOOL_ADMIN'); await mk(A, 'office@alpha.in', 'OFFICE_MANAGER'); await mk(A, 'teacher@alpha.in', 'TEACHER');
    const p1 = await mk(A, 'parent1@alpha.in', 'PARENT'); const p2 = await mk(A, 'parent2@alpha.in', 'PARENT'); const stu = await mk(A, 'student@alpha.in', 'STUDENT'); await mk(B, 'admin@beta.in', 'SCHOOL_ADMIN');
    for (const e of ['admin', 'office', 'teacher', 'parent1', 'parent2', 'student']) tok[e] = as(await login(`${e}@alpha.in`)); tok.betaAdmin = as(await login('admin@beta.in', 'beta'));
    const mkKid = async (n) => (await tok.admin.json('/students', { firstName: n, lastName: 'Kid', dateOfBirth: '2016-02-02', gender: 'female' })).body.data.student;
    kid = await mkKid('Asha'); otherKid = await mkKid('Other'); archivedKid = await mkKid('Old'); studentKid = await mkKid('Self');
    await Student.updateOne({ _id: archivedKid._id }, { status: 'archived' }); await Student.updateOne({ _id: studentKid._id }, { userId: stu._id });
    const g1 = await Guardian.create({ schoolId: school._id, firstName: 'Mother', lastName: 'One', phone: '9876543210', userId: p1._id });
    await StudentGuardian.create({ schoolId: school._id, studentId: kid._id, guardianId: g1._id, relationship: 'mother', isPrimary: true, verifiedAt: new Date() });
    const g2 = await Guardian.create({ schoolId: school._id, firstName: 'Father', lastName: 'Two', phone: '9876543211', userId: p2._id });
    await StudentGuardian.create({ schoolId: school._id, studentId: otherKid._id, guardianId: g2._id, relationship: 'father', isPrimary: true, verifiedAt: null }); // NOT verified by the school
  });
  afterAll(async () => { await mongoose.disconnect(); });

  it('school logo: admin uploads a large picture, it is shrunk, served to staff and publicly by school code, and cached with a validator', async () => {
    const res = await tok.admin.upload('put', '/school/logo', await pic(1600, 800, 'png'), 'logo.png');
    expect(res.status).toBe(200); expect(res.body.data.logo.width).toBeLessThanOrEqual(512);
    const staff = await tok.admin.get('/school/logo'); expect([staff.status, staff.headers['content-type']]).toEqual([200, 'image/png']);
    const dims = await sharp(staff.body).metadata(); expect(Math.max(dims.width, dims.height)).toBeLessThanOrEqual(512);
    const pub = await request(app).get(api('/public/school-logo/alpha')); // no sign-in
    expect(pub.status).toBe(200); expect(pub.headers['cache-control']).toBe('public, max-age=300'); expect(pub.headers['cross-origin-resource-policy']).toBe('cross-origin'); expect(pub.headers['x-content-type-options']).toBe('nosniff');
    expect((await request(app).get(api('/public/school-logo/alpha')).set('If-None-Match', pub.headers.etag)).status).toBe(304);
    const profile = (await tok.admin.get('/school')).body.data.school.branding;
    expect(profile).toMatchObject({ hasLogo: true, logoUrl: '/api/v1/school/logo' }); expect(JSON.stringify(profile)).not.toMatch(/logoMediaId/);
  });
  it('school logo: only schools.update may change it; fake pictures and other files are refused', async () => {
    expect((await tok.office.upload('put', '/school/logo', await pic(50, 50))).status).toBe(403); expect((await tok.teacher.get('/school/logo')).status).toBe(403);
    const html = await tok.admin.upload('put', '/school/logo', Buffer.from('<html><script>alert(1)</script></html>'), 'logo.jpg'); expect([html.status, html.body.error.code]).toEqual([415, 'UNSUPPORTED_FILE_TYPE']);
    const big = await tok.admin.upload('put', '/school/logo', Buffer.alloc(2 * 1024 * 1024 + 10, 1), 'big.jpg'); expect(big.status).toBe(413);
  });
  it('school logo: replacing leaves exactly one logo and deletes the old file; removing makes the public logo disappear', async () => {
    const before = await MediaAsset.findOne({ schoolId: school._id, purpose: 'school_logo' });
    expect((await tok.admin.upload('put', '/school/logo', await pic(300, 300))).status).toBe(200);
    expect(await MediaAsset.countDocuments({ schoolId: school._id, purpose: 'school_logo' })).toBe(1); expect(await blobExists(before.storageKey)).toBe(false);
    const now = await MediaAsset.findOne({ schoolId: school._id, purpose: 'school_logo' }); expect(now.mimeType).toBe('image/jpeg');
    expect((await tok.admin.del('/school/logo')).status).toBe(200);
    expect(await MediaAsset.countDocuments({ schoolId: school._id, purpose: 'school_logo' })).toBe(0); expect(await blobExists(now.storageKey)).toBe(false);
    expect((await request(app).get(api('/public/school-logo/alpha'))).status).toBe(404); expect((await tok.admin.del('/school/logo')).status).toBe(404);
    expect((await request(app).get(api('/public/school-logo/nosuch'))).status).toBe(404);
  });

  it('student photo: the office uploads it, EXIF is gone, and the student record says hasPhoto without exposing internals', async () => {
    const withGps = await sharp({ create: { width: 1500, height: 1000, channels: 3, background: '#884422' } }).withExif({ GPS: { GPSLatitudeRef: 'N', GPSLatitude: '22/1 43/1 0/1' } }).jpeg().toBuffer();
    expect((await tok.office.upload('put', `/students/${kid._id}/photo`, withGps)).status).toBe(200);
    const got = await tok.office.get(`/students/${kid._id}/photo`); expect([got.status, got.headers['content-type'], got.headers['cache-control']]).toEqual([200, 'image/jpeg', 'private, max-age=60']);
    expect(got.headers['cross-origin-resource-policy']).toBe('same-origin'); // a private picture can never be embedded by another site expect((await sharp(got.body).metadata()).exif).toBeUndefined();
    const rec = (await tok.office.get(`/students/${kid._id}`)).body.data.student; expect(rec.hasPhoto).toBe(true); expect(rec.photoMediaId).toBeUndefined();
    expect((await tok.office.get(`/students/${otherKid._id}`)).body.data.student.hasPhoto).toBe(false);
  });
  it('student photo: a teacher with no class assignment, another school\'s admin and anonymous callers cannot see or change it', async () => {
    expect((await tok.teacher.get(`/students/${kid._id}/photo`)).status).toBe(404); expect((await tok.teacher.upload('put', `/students/${kid._id}/photo`, await pic(50, 50))).status).toBe(403); // teachers hold students.read only
    expect((await tok.betaAdmin.get(`/students/${kid._id}/photo`)).status).toBe(404); expect((await tok.betaAdmin.upload('put', `/students/${kid._id}/photo`, await pic(50, 50))).status).toBe(404);
    expect((await request(app).get(api(`/students/${kid._id}/photo`))).status).toBe(401);
    expect((await tok.office.get(`/students/${otherKid._id}/photo`)).status).toBe(404); // no photo yet
  });
  it('student photo: an archived student is read-only', async () => {
    const res = await tok.admin.upload('put', `/students/${archivedKid._id}/photo`, await pic(50, 50)); expect([res.status, res.body.error.code]).toEqual([409, 'INVALID_STATE_TRANSITION']);
  });
  it('student photo: a verified parent sees their own child only; an unverified link and unrelated parents get 404', async () => {
    expect((await tok.parent1.get(`/portal/parent/children/${kid._id}/photo`)).status).toBe(200);
    expect((await tok.parent1.get(`/portal/parent/children/${otherKid._id}/photo`)).status).toBe(404); // not their child
    expect((await tok.parent2.get(`/portal/parent/children/${kid._id}/photo`)).status).toBe(404);
    expect((await tok.parent2.get(`/portal/parent/children/${otherKid._id}/photo`)).status).toBe(404); // linked, but the school has not verified the link
  });
  it('student photo: the student sees only their own photo in the student portal', async () => {
    expect((await tok.student.get('/portal/student/photo')).status).toBe(404); // none yet
    expect((await tok.office.upload('put', `/students/${studentKid._id}/photo`, await pic(300, 400))).status).toBe(200);
    const mine = await tok.student.get('/portal/student/photo'); expect([mine.status, mine.headers['content-type']]).toEqual([200, 'image/jpeg']);
  });
  it('student photo: replacing keeps one picture and deletes the old file; removing makes it 404 everywhere', async () => {
    const first = await MediaAsset.findOne({ schoolId: school._id, purpose: 'student_photo', ownerId: kid._id });
    expect((await tok.office.upload('put', `/students/${kid._id}/photo`, await pic(200, 200))).status).toBe(200);
    expect(await MediaAsset.countDocuments({ purpose: 'student_photo', ownerId: kid._id })).toBe(1); expect(await blobExists(first.storageKey)).toBe(false);
    const now = await MediaAsset.findOne({ purpose: 'student_photo', ownerId: kid._id });
    expect((await tok.office.del(`/students/${kid._id}/photo`)).status).toBe(200);
    expect(await blobExists(now.storageKey)).toBe(false); expect(await MediaAsset.countDocuments({ ownerId: kid._id })).toBe(0);
    for (const t of [tok.office.get(`/students/${kid._id}/photo`), tok.parent1.get(`/portal/parent/children/${kid._id}/photo`)]) expect((await t).status).toBe(404);
    expect((await tok.office.del(`/students/${kid._id}/photo`)).status).toBe(404);
  });
  it('student photo: if the picture store is down the upload fails cleanly and nothing is left half-saved', async () => {
    const spy = vi.spyOn(mediaStorage, 'put').mockRejectedValueOnce(Object.assign(new Error('x'), { status: 502, code: 'STORAGE_UNAVAILABLE', isOperational: true }));
    const res = await tok.office.upload('put', `/students/${otherKid._id}/photo`, await pic(100, 100)); expect(res.status).toBe(502); spy.mockRestore();
    expect(await MediaAsset.countDocuments({ ownerId: otherKid._id })).toBe(0); expect((await Student.findById(otherKid._id)).photoMediaId).toBeNull();
  });
  it('pictures work the same when the store is Cloudinary-style (everything goes through the storage adapter)', async () => {
    const cloud = new Map(); let n = 0;
    const put = vi.spyOn(mediaStorage, 'put').mockImplementation(async (sid, buf) => { const k = `cld:school-erp/${sid}/${++n}:jpg`; cloud.set(k, buf); return k; });
    const get = vi.spyOn(mediaStorage, 'get').mockImplementation(async (k) => cloud.get(k)); const rm = vi.spyOn(mediaStorage, 'remove').mockImplementation(async (k) => { cloud.delete(k); });
    expect((await tok.office.upload('put', `/students/${otherKid._id}/photo`, await pic(120, 120))).status).toBe(200);
    expect(cloud.size).toBe(1); expect([...cloud.keys()][0]).toMatch(/^cld:school-erp\//);
    expect((await tok.office.get(`/students/${otherKid._id}/photo`)).status).toBe(200);
    expect((await tok.office.upload('put', `/students/${otherKid._id}/photo`, await pic(130, 130))).status).toBe(200); expect(cloud.size).toBe(1); // the replaced one was deleted from the cloud
    expect((await tok.office.del(`/students/${otherKid._id}/photo`)).status).toBe(200); expect(cloud.size).toBe(0);
    put.mockRestore(); get.mockRestore(); rm.mockRestore();
  });

  it('gallery: photos and video links are added, listed, and removed; only safe video hosts are accepted', async () => {
    const add = await tok.admin.upload('post', '/school/gallery', await pic(2000, 1000), 'sports.jpg', { caption: 'Sports day' });
    expect(add.status).toBe(201); expect(add.body.data.item).toMatchObject({ type: 'photo', caption: 'Sports day' });
    const vid = await tok.admin.json('/school/gallery/videos', { url: 'https://www.youtube.com/watch?v=abc123', title: 'Annual day' }); expect([vid.status, vid.body.data.item.type]).toEqual([201, 'video']);
    for (const bad of ['http://www.youtube.com/watch?v=1', 'https://youtube.com.evil.com/x', 'javascript:alert(1)']) expect((await tok.admin.json('/school/gallery/videos', { url: bad })).status).toBe(400);
    const list = (await tok.admin.get('/school/gallery')).body.data.items; expect(list.map((i) => i.type).sort()).toEqual(['photo', 'video']);
    const file = await tok.admin.get(add.body.data.item.url.replace('/api/v1', '')); expect([file.status, file.headers['content-type']]).toEqual([200, 'image/jpeg']);
    expect((await tok.office.json('/school/gallery/videos', { url: 'https://youtu.be/abc' })).status).toBe(403);
    const key = (await MediaAsset.findById(add.body.data.item.id)).storageKey;
    expect((await tok.admin.del(`/school/gallery/${add.body.data.item.id}`)).status).toBe(200); expect(await blobExists(key)).toBe(false);
    expect((await tok.admin.del(`/school/gallery/${vid.body.data.item.id}`)).status).toBe(200); expect((await tok.admin.get('/school/gallery')).body.data.items).toEqual([]);
    expect((await tok.betaAdmin.get(`/school/gallery/${add.body.data.item.id}/file`)).status).toBe(404);
  });
});
