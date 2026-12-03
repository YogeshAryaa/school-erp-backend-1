import { env } from '../../config/env.js';
import { cloudinaryConfig } from '../../config/cloudinary.js';
import { localStorageAdapter } from '../documents/storage.js';
import { createCloudinaryAdapter } from './cloudinaryStorage.js';

/**
 * Where pictures live. New pictures go to the configured store (MEDIA_STORAGE=cloudinary or local); reading and deleting follow the KEY, so pictures
 * saved earlier on the other store keep working after a switch. Cloudinary keys start with "cld:". Private documents (PDFs, medical, ID) never use this:
 * they stay on the document store.
 */
export function createMediaStorage({ cloud, local }) {
  const need = () => { if (!cloud) throw new Error('This picture is stored on Cloudinary, but Cloudinary is not configured'); return cloud; };
  const isCloud = (key) => String(key).startsWith('cld:');
  return {
    put: async (schoolId, buffer) => (cloud ?? local).put(schoolId, buffer),
    get: async (key) => (isCloud(key) ? need().get(key) : local.get(key)), // async: every failure is a rejected promise, never a throw
    remove: async (key) => (isCloud(key) ? need().remove(key) : local.remove(key)),
  };
}
const cfg = cloudinaryConfig(env);
export const mediaStorage = createMediaStorage({ cloud: env.MEDIA_STORAGE === 'cloudinary' && cfg ? createCloudinaryAdapter(cfg) : null, local: localStorageAdapter });
