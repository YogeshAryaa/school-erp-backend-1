import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from '../../config/env.js';

/**
 * Private object storage adapter. Files are NEVER served from a public folder; they are only reachable through
 * authorised signed-link downloads. `local` is for development/single-server staging. For production implement the same
 * interface (put/get/remove) with S3/GCS (private bucket, server-side encryption) and select it here.
 */
const root = () => path.resolve(env.STORAGE_DIR);

export const localStorageAdapter = {
  async put(schoolId, buffer) {
    const key = `${schoolId}/${crypto.randomUUID()}`;
    const full = path.join(root(), key);
    await fs.mkdir(path.dirname(full), { recursive: true, mode: 0o700 });
    await fs.writeFile(full, buffer, { mode: 0o600, flag: 'wx' });
    return key;
  },
  async get(key) {
    const full = path.resolve(root(), key);
    if (!full.startsWith(`${root()}${path.sep}`)) throw new Error('Invalid storage key'); // path traversal guard
    return fs.readFile(full);
  },
  async remove(key) {
    const full = path.resolve(root(), key);
    if (full.startsWith(`${root()}${path.sep}`)) await fs.rm(full, { force: true });
  },
};

export const storage = localStorageAdapter;
