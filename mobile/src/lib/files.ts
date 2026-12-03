/**
 * File helpers: authenticated downloads (PDF report cards, receipts, payslips ...), the share sheet, and device file picking.
 * expo-file-system changed its API in SDK 54 (new File/Paths classes vs `expo-file-system/legacy`); both are tried so a minor
 * SDK change does not break downloads. All native modules are loaded lazily and failures surface as readable errors.
 */
import { Linking } from 'react-native';
import { ApiError, fetchBinary, getServerOrigin } from '../api/client';
import type { Query } from '../api/client';

const safeName = (n: string) => n.replace(/[^\w.\-]+/g, '_').slice(0, 80) || 'download';

function toBase64(bytes: Uint8Array): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = bytes[i + 1], c = bytes[i + 2];
    out += chars[a >> 2] + chars[((a & 3) << 4) | ((b ?? 0) >> 4)];
    out += b === undefined ? '=' : chars[((b & 15) << 2) | ((c ?? 0) >> 6)];
    out += c === undefined ? '=' : chars[c & 63];
  }
  return out;
}

async function writeCacheFile(name: string, bytes: Uint8Array): Promise<string> {
  // New API (SDK 54+)
  try {
    const FS: any = require('expo-file-system');
    if (FS.File && FS.Paths) {
      const file = new FS.File(FS.Paths.cache, name);
      if (file.exists) file.delete();
      file.create();
      file.write(bytes);
      return file.uri as string;
    }
  } catch { /* try legacy */ }
  // Legacy API
  try {
    let FS: any;
    try { FS = require('expo-file-system/legacy'); } catch { FS = require('expo-file-system'); }
    const uri = `${FS.cacheDirectory}${name}`;
    await FS.writeAsStringAsync(uri, toBase64(bytes), { encoding: FS.EncodingType?.Base64 ?? 'base64' });
    return uri;
  } catch {
    throw new ApiError(0, 'FILE_ERROR', 'Could not save the file on this device.');
  }
}

export async function shareFile(uri: string, mimeType = 'application/pdf'): Promise<void> {
  try {
    const Sharing: any = require('expo-sharing');
    if (await Sharing.isAvailableAsync()) { await Sharing.shareAsync(uri, { mimeType, dialogTitle: 'Open or share' }); return; }
  } catch { /* fall through */ }
  await Linking.openURL(uri);
}

/** Downloads an authenticated endpoint (e.g. `/payments/{id}/receipt`, `/report-cards/pdf`) and opens the share/preview sheet. */
export async function downloadAndShare(path: string, opts: { query?: Query; filename?: string } = {}): Promise<void> {
  const { response, contentType, filename } = await fetchBinary(path, opts.query);
  const buf: ArrayBuffer = await response.arrayBuffer();
  const ext = contentType.includes('pdf') ? '.pdf' : contentType.includes('png') ? '.png' : contentType.includes('jpeg') ? '.jpg' : contentType.includes('csv') ? '.csv' : contentType.includes('spreadsheet') ? '.xlsx' : '';
  const base = safeName(opts.filename ?? filename ?? 'download');
  const name = ext && !base.toLowerCase().endsWith(ext) ? `${base}${ext}` : base;
  const uri = await writeCacheFile(name, new Uint8Array(buf));
  await shareFile(uri, contentType.split(';')[0]);
}

/**
 * Opens a link the API handed back from a `.../download-link` call. Accepts an absolute URL or a server-relative path
 * (the signed token is the credential, so no Authorization header is needed).
 */
export async function openSignedLink(link: string): Promise<void> {
  const url = /^https?:\/\//i.test(link) ? link : `${getServerOrigin()}${link.startsWith('/') ? '' : '/'}${link}`;
  await Linking.openURL(url);
}

export type PickedFile = { uri: string; name: string; type: string; size?: number };

/** Lets the user choose a PDF/image from the device. Returns null if cancelled. */
export async function pickFile(accept: 'image' | 'pdf' | 'any' = 'any'): Promise<PickedFile | null> {
  const DocumentPicker: any = require('expo-document-picker');
  const type = accept === 'image' ? ['image/jpeg', 'image/png'] : accept === 'pdf' ? ['application/pdf'] : ['application/pdf', 'image/jpeg', 'image/png'];
  const res = await DocumentPicker.getDocumentAsync({ type, copyToCacheDirectory: true, multiple: false });
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  return { uri: a.uri, name: a.name ?? 'upload', type: a.mimeType ?? 'application/octet-stream', size: a.size };
}

/** Builds multipart form data: plain values as text fields, one file under `fileField`. */
export function buildFormData(values: Record<string, unknown>, fileField?: string, file?: PickedFile | null): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(values)) {
    if (v === undefined || v === null || v === '') continue;
    fd.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
  }
  if (fileField && file) fd.append(fileField, { uri: file.uri, name: file.name, type: file.type } as any);
  return fd;
}
