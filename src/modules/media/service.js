import { AppError } from '../../shared/errors/AppError.js';
import { recordAudit } from '../audit/service.js';
import { mediaStorage as storage } from './storage.js';
import { scanner } from '../documents/scanner.js';
import { School } from '../schools/model.js';
import { Student } from '../students/model.js';
import { getVisibleStudent } from '../students/access.js';
import { MediaAsset } from './model.js';
import { processImage } from './image.js';

export const MAX_GALLERY_PHOTOS = 30; export const MAX_GALLERY_VIDEOS = 10;
/** Video is never uploaded to this server: only links to a video host the school already uses. Hosts are listed here on purpose. */
export const VIDEO_HOSTS = ['www.youtube.com', 'youtube.com', 'youtu.be', 'www.youtube-nocookie.com', 'vimeo.com', 'player.vimeo.com'];
export function checkVideoUrl(raw) {
  let u; try { u = new URL(raw); } catch { return null; }
  return u.protocol === 'https:' && !u.username && !u.password && VIDEO_HOSTS.includes(u.hostname.toLowerCase()) ? u.toString() : null;
}

async function storeImage({ schoolId, actorId, purpose, ownerId, kind, file, caption }) {
  const img = await processImage(file, kind);
  const verdict = await scanner.scan(img.buffer);
  if (!verdict.clean) throw new AppError(422, 'MALWARE_DETECTED', 'The file failed malware scanning.');
  const storageKey = await storage.put(schoolId, img.buffer);
  try { return await MediaAsset.create({ schoolId, purpose, ownerId, storageKey, mimeType: img.mimeType, sizeBytes: img.sizeBytes, width: img.width, height: img.height, sha256: img.sha256, caption, uploadedBy: actorId }); }
  catch (err) { await storage.remove(storageKey); throw err; } // never leave a blob without a row
}
/** Removes an asset row and its bytes. Best effort on the bytes: a leftover file is harmless, a missing one is not. */
async function discard(schoolId, assetId) {
  if (!assetId) return;
  const a = await MediaAsset.findOneAndDelete({ _id: assetId, schoolId });
  if (a?.storageKey) await storage.remove(a.storageKey).catch(() => {});
}
async function read(schoolId, assetId) {
  const a = assetId ? await MediaAsset.findOne({ _id: assetId, schoolId }).lean() : null;
  if (!a?.storageKey) throw AppError.notFound('Picture not found.');
  return { buffer: await storage.get(a.storageKey), mimeType: a.mimeType, etag: `"${a.sha256}"` };
}
const urlOf = (a) => (a.purpose === 'school_video' ? a.externalUrl : `/api/v1/school/gallery/${a._id}/file`);
const publicItem = (a) => ({ id: a._id, type: a.purpose === 'school_video' ? 'video' : 'photo', caption: a.caption ?? null, url: urlOf(a), width: a.width, height: a.height, addedAt: a.createdAt });

/* ------------------------------------------------------------- school logo */
export async function setSchoolLogo(schoolId, actorId, file, ctx) {
  const asset = await storeImage({ schoolId, actorId, purpose: 'school_logo', kind: 'logo', file });
  const before = await School.findOneAndUpdate({ _id: schoolId }, { $set: { 'branding.logoMediaId': asset._id } }, { new: false }).select('branding').lean();
  if (!before) { await discard(schoolId, asset._id); throw AppError.notFound('School not found.'); }
  await discard(schoolId, before.branding?.logoMediaId); // each upload removes exactly the logo it replaced, so concurrent uploads leave no orphans
  await recordAudit(ctx, { schoolId, actorId, action: 'school.logo.set', resourceType: 'school', resourceId: schoolId, changes: { mimeType: asset.mimeType, sizeBytes: asset.sizeBytes } });
  return { data: { logo: { url: '/api/v1/school/logo', mimeType: asset.mimeType, width: asset.width, height: asset.height } } };
}
export async function removeSchoolLogo(schoolId, actorId, ctx) {
  const before = await School.findOneAndUpdate({ _id: schoolId }, { $set: { 'branding.logoMediaId': null } }, { new: false }).select('branding').lean();
  if (!before?.branding?.logoMediaId) throw AppError.notFound('The school has no logo.');
  await discard(schoolId, before.branding.logoMediaId);
  await recordAudit(ctx, { schoolId, actorId, action: 'school.logo.remove', resourceType: 'school', resourceId: schoolId });
  return { data: { removed: true } };
}
export async function getSchoolLogo(schoolId) { const s = await School.findById(schoolId).select('branding').lean(); return read(schoolId, s?.branding?.logoMediaId); }
/** For the login page, before anyone is signed in: the logo is the school's own public branding, found by school code. */
export async function getSchoolLogoByCode(code) {
  const s = await School.findOne({ code: String(code).toLowerCase(), status: 'active' }).select('branding').lean();
  if (!s) throw AppError.notFound('Picture not found.');
  return read(s._id, s.branding?.logoMediaId);
}
/** Used by the PDF documents: the logo bytes, or null when the school has none (or storage cannot be read: a missing logo never blocks a document). */
export async function logoForDocuments(schoolId) {
  try { const { buffer } = await getSchoolLogo(schoolId); return buffer; } catch { return null; }
}

/* ----------------------------------------------------------- student photo */
export async function setStudentPhoto(schoolId, grants, actorId, studentId, file, ctx) {
  const student = await getVisibleStudent(schoolId, grants, studentId, 'status');
  if (student.status === 'archived') throw AppError.conflict('Archived students are read-only.', 'INVALID_STATE_TRANSITION');
  const asset = await storeImage({ schoolId, actorId, purpose: 'student_photo', ownerId: studentId, kind: 'student', file });
  const before = await Student.findOneAndUpdate({ _id: studentId, schoolId }, { $set: { photoMediaId: asset._id } }, { new: false }).select('photoMediaId').lean();
  await discard(schoolId, before?.photoMediaId);
  await recordAudit(ctx, { schoolId, actorId, action: 'students.photo.set', resourceType: 'student', resourceId: studentId, changes: { sizeBytes: asset.sizeBytes } });
  return { data: { photo: { url: `/api/v1/students/${studentId}/photo`, width: asset.width, height: asset.height } } };
}
export async function removeStudentPhoto(schoolId, grants, actorId, studentId, ctx) {
  await getVisibleStudent(schoolId, grants, studentId, 'status');
  const before = await Student.findOneAndUpdate({ _id: studentId, schoolId }, { $set: { photoMediaId: null } }, { new: false }).select('photoMediaId').lean();
  if (!before?.photoMediaId) throw AppError.notFound('This student has no photo.');
  await discard(schoolId, before.photoMediaId);
  await recordAudit(ctx, { schoolId, actorId, action: 'students.photo.remove', resourceType: 'student', resourceId: studentId });
  return { data: { removed: true } };
}
export async function getStudentPhoto(schoolId, grants, studentId) {
  const student = await getVisibleStudent(schoolId, grants, studentId, 'photoMediaId');
  return read(schoolId, student.photoMediaId);
}
/** The portals have already proved who the student is (a verified link, or the signed-in student); only the id is needed here. */
export async function getStudentPhotoForPortal(schoolId, studentId) {
  const s = await Student.findOne({ _id: studentId, schoolId, status: { $ne: 'archived' } }).select('photoMediaId').lean();
  return read(schoolId, s?.photoMediaId);
}

/* ------------------------------------------------------------ school gallery */
export async function listGallery(schoolId) {
  const items = await MediaAsset.find({ schoolId, purpose: { $in: ['school_gallery', 'school_video'] } }).sort({ createdAt: -1 }).lean();
  return { data: { items: items.map(publicItem) } };
}
export async function addGalleryPhoto(schoolId, actorId, file, caption, ctx) {
  if (await MediaAsset.countDocuments({ schoolId, purpose: 'school_gallery' }) >= MAX_GALLERY_PHOTOS) throw AppError.conflict(`The gallery holds at most ${MAX_GALLERY_PHOTOS} photos. Remove one first.`, 'LIMIT_REACHED');
  const asset = await storeImage({ schoolId, actorId, purpose: 'school_gallery', kind: 'gallery', file, caption });
  await recordAudit(ctx, { schoolId, actorId, action: 'school.gallery.add', resourceType: 'media', resourceId: asset._id, changes: { type: 'photo' } });
  return { data: { item: publicItem(asset) } };
}
export async function addGalleryVideo(schoolId, actorId, { url, title }, ctx) {
  const safe = checkVideoUrl(url);
  if (!safe) throw AppError.validation([{ location: 'body', path: 'url', message: 'Use an https link from YouTube or Vimeo.' }]);
  if (await MediaAsset.countDocuments({ schoolId, purpose: 'school_video' }) >= MAX_GALLERY_VIDEOS) throw AppError.conflict(`The gallery holds at most ${MAX_GALLERY_VIDEOS} videos. Remove one first.`, 'LIMIT_REACHED');
  const asset = await MediaAsset.create({ schoolId, purpose: 'school_video', externalUrl: safe, caption: title, uploadedBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'school.gallery.add', resourceType: 'media', resourceId: asset._id, changes: { type: 'video' } });
  return { data: { item: publicItem(asset) } };
}
export async function getGalleryFile(schoolId, id) {
  const a = await MediaAsset.findOne({ _id: id, schoolId, purpose: 'school_gallery' }).select('_id').lean();
  if (!a) throw AppError.notFound('Picture not found.');
  return read(schoolId, id);
}
export async function removeGalleryItem(schoolId, actorId, id, ctx) {
  const a = await MediaAsset.findOne({ _id: id, schoolId, purpose: { $in: ['school_gallery', 'school_video'] } }).select('purpose').lean();
  if (!a) throw AppError.notFound('Gallery item not found.');
  await discard(schoolId, id);
  await recordAudit(ctx, { schoolId, actorId, action: 'school.gallery.remove', resourceType: 'media', resourceId: id, changes: { type: a.purpose === 'school_video' ? 'video' : 'photo' } });
  return { data: { removed: true } };
}
