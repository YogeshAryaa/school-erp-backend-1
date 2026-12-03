import sharp from 'sharp';
import crypto from 'node:crypto';
import { AppError } from '../../shared/errors/AppError.js';

/** What each kind of picture is allowed to become. Everything is decoded and re-encoded: the stored file is never the uploaded file. */
export const IMAGE_KINDS = {
  logo: { maxSide: 512, allowPng: true, maxUploadBytes: 2 * 1024 * 1024 },
  student: { maxSide: 600, allowPng: false, maxUploadBytes: 3 * 1024 * 1024 },
  gallery: { maxSide: 1600, allowPng: false, maxUploadBytes: 5 * 1024 * 1024 },
};
const MAX_INPUT_PIXELS = 24_000_000; // refuses decompression bombs before decoding them

/** Only JPEG and PNG, decided from the first bytes. The declared file name and type are ignored. SVG, GIF and WebP are not accepted (SVG can carry scripts). */
export function sniffImage(buf) {
  if (buf?.length > 8 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf?.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

/**
 * Validates, straightens (EXIF orientation), shrinks and re-encodes. Re-encoding drops EXIF and other metadata (a phone photo of a child can carry GPS
 * coordinates) and removes anything hidden after the image data. Logos keep PNG transparency; photos become JPEG.
 */
export async function processImage(file, kind) {
  const rule = IMAGE_KINDS[kind];
  if (!file?.buffer?.length) throw AppError.validation([{ location: 'body', path: 'file', message: 'A picture is required (multipart field "file")' }]);
  if (file.buffer.length > rule.maxUploadBytes) throw new AppError(413, 'PAYLOAD_TOO_LARGE', `The picture is too large (maximum ${rule.maxUploadBytes / 1024 / 1024} MB).`);
  const mime = sniffImage(file.buffer);
  if (!mime) throw new AppError(415, 'UNSUPPORTED_FILE_TYPE', 'Only JPEG and PNG pictures are accepted.');
  try {
    let pipe = sharp(file.buffer, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' }).rotate().resize({ width: rule.maxSide, height: rule.maxSide, fit: 'inside', withoutEnlargement: true });
    const usePng = rule.allowPng && mime === 'image/png';
    pipe = usePng ? pipe.png({ compressionLevel: 9 }) : pipe.flatten({ background: '#ffffff' }).jpeg({ quality: 82, mozjpeg: true });
    const { data, info } = await pipe.toBuffer({ resolveWithObject: true });
    return { buffer: data, mimeType: usePng ? 'image/png' : 'image/jpeg', width: info.width, height: info.height, sizeBytes: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex') };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(422, 'INVALID_IMAGE', 'This picture could not be read. Try saving it again as a JPEG or PNG.');
  }
}
