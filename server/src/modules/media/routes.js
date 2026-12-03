import { Router } from 'express';
import multer from 'multer';
import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { ok } from '../../shared/utils/response.js';
import { createLimiter } from '../../middleware/rateLimiter.js';
import { validateRequest as v } from '../../middleware/validateRequest.js';
import { guard, handler } from '../../shared/http.js';
import { IMAGE_KINDS } from './image.js';
import * as val from './validation.js';
import * as s from './service.js';

/** In memory, one file, and a size ceiling per kind: bigger files are refused before they are fully read. */
const uploader = (kind) => multer({ storage: multer.memoryStorage(), limits: { fileSize: IMAGE_KINDS[kind].maxUploadBytes, files: 1, fields: 4 } }).single('file');
const id = { params: val.idParams };

/** Sends picture bytes. `shared` is only for the school's own public branding; everything about a person is private to the signed-in viewer. */
export const sendImage = (res, req, { buffer, mimeType, etag }, { shared = false } = {}) => {
  res.set({ 'Content-Type': mimeType, 'X-Content-Type-Options': 'nosniff', ETag: etag, 'Cache-Control': shared ? 'public, max-age=300' : 'private, max-age=60', 'Content-Disposition': 'inline',
    ...(shared && { 'Cross-Origin-Resource-Policy': 'cross-origin' }) });
  if (req.headers['if-none-match'] === etag) return res.status(304).end();
  return res.send(buffer);
};
const image = (fn, opts) => asyncHandler(async (req, res) => sendImage(res, req, await fn(req), opts));

/* ---- mounted at /school: logo and gallery (managing needs schools.update, viewing needs schools.read) ---- */
export const schoolMediaRouter = Router();
schoolMediaRouter.put('/logo', ...guard('schools.update'), uploader('logo'), handler(({ schoolId, actorId, file, ctx }) => s.setSchoolLogo(schoolId, actorId, file, ctx)));
schoolMediaRouter.delete('/logo', ...guard('schools.update'), handler(({ schoolId, actorId, ctx }) => s.removeSchoolLogo(schoolId, actorId, ctx)));
schoolMediaRouter.get('/logo', ...guard('schools.read'), image((req) => s.getSchoolLogo(req.schoolId)));
schoolMediaRouter.get('/gallery', ...guard('schools.read'), handler(({ schoolId }) => s.listGallery(schoolId)));
schoolMediaRouter.post('/gallery', ...guard('schools.update'), uploader('gallery'), v({ body: val.captionBody }), handler(({ schoolId, actorId, file, body, ctx }) => s.addGalleryPhoto(schoolId, actorId, file, body.caption, ctx), { status: 201 }));
schoolMediaRouter.post('/gallery/videos', ...guard('schools.update'), v({ body: val.videoBody }), handler(({ schoolId, actorId, body, ctx }) => s.addGalleryVideo(schoolId, actorId, body, ctx), { status: 201 }));
schoolMediaRouter.get('/gallery/:id/file', ...guard('schools.read'), v(id), image((req) => s.getGalleryFile(req.schoolId, req.params.id)));
schoolMediaRouter.delete('/gallery/:id', ...guard('schools.update'), v(id), handler(({ schoolId, actorId, params, ctx }) => s.removeGalleryItem(schoolId, actorId, params.id, ctx)));

/* ---- mounted at /students: one photo per student, only for people who may see or change that student ---- */
export const studentPhotoRouter = Router();
studentPhotoRouter.put('/:id/photo', ...guard('students.update'), v(id), uploader('student'), handler(({ schoolId, grants, actorId, params, file, ctx }) => s.setStudentPhoto(schoolId, grants, actorId, params.id, file, ctx)));
studentPhotoRouter.delete('/:id/photo', ...guard('students.update'), v(id), handler(({ schoolId, grants, actorId, params, ctx }) => s.removeStudentPhoto(schoolId, grants, actorId, params.id, ctx)));
studentPhotoRouter.get('/:id/photo', ...guard('students.read'), v(id), image((req) => s.getStudentPhoto(req.schoolId, req.matchedGrants, req.params.id)));

/* ---- mounted at /public: no sign-in. Only the school's logo, found by school code. ---- */
export const publicMediaRouter = Router();
publicMediaRouter.get('/school-logo/:code', createLimiter({ windowMs: 60_000, max: 120 }), v({ params: val.codeParams }), image((req) => s.getSchoolLogoByCode(req.params.code), { shared: true }));
