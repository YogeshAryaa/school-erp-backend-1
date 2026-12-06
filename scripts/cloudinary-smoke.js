// Checks your Cloudinary account really works as the picture store. Run it with your credentials in the environment:
//   CLOUDINARY_URL=cloudinary://API_KEY:API_SECRET@CLOUD_NAME npm run smoke:cloudinary
// (or CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET). It uploads a tiny test picture, reads it back, deletes it,
// and confirms the picture has no public link. Nothing else in your account is touched.
process.env.JWT_ACCESS_SECRET ??= 'smoke-test-secret-smoke-test-secret-123'; process.env.MONGODB_URI ??= 'mongodb://unused'; // only so the shared config loads; neither is used here
const { cloudinaryConfig } = await import('../src/config/cloudinary.js');
const { createCloudinaryAdapter } = await import('../src/modules/media/cloudinaryStorage.js');
const sharp = (await import('sharp')).default;

const cfg = cloudinaryConfig(process.env);
if (!cfg) { console.error('FAIL: set CLOUDINARY_URL, or CLOUDINARY_CLOUD_NAME + CLOUDINARY_API_KEY + CLOUDINARY_API_SECRET'); process.exit(1); }
const store = createCloudinaryAdapter(cfg); let failed = false; let key;
const step = async (name, fn) => { try { await fn(); console.log(`PASS  ${name}`); } catch (e) { failed = true; console.error(`FAIL  ${name}: ${e.message}`); } };

const picture = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#5b1f4b' } }).jpeg().toBuffer();
await step('upload a test picture', async () => { key = await store.put('smoke-test', picture); if (!key.startsWith('cld:')) throw new Error(`unexpected key ${key}`); });
if (key) {
  await step('read it back, byte for byte', async () => { const back = await store.get(key); if (!back.equals(picture)) throw new Error(`got ${back.length} bytes, expected ${picture.length} (Cloudinary may be altering originals)`); });
  await step('it has NO public link (anonymous requests are refused)', async () => {
    const id = key.slice(4, key.lastIndexOf(':'));
    for (const path of [`image/upload/${id}.jpg`, `image/authenticated/${id}.jpg`]) {
      const res = await fetch(`https://res.cloudinary.com/${cfg.cloud}/${path}`);
      if (res.ok) throw new Error(`anyone can open https://res.cloudinary.com/${cfg.cloud}/${path} (status ${res.status})`);
    }
  });
  await step('delete it', async () => { await store.remove(key); });
  await step('it is really gone', async () => { try { await store.get(key); } catch { return; } throw new Error('still readable after delete'); });
}
console.log(failed ? '\nCloudinary is NOT ready: fix the FAIL lines above.' : '\nCloudinary is ready: set MEDIA_STORAGE=cloudinary.');
process.exit(failed ? 1 : 0);
