/** Cloudinary credentials come either as three variables or as the single CLOUDINARY_URL the Cloudinary dashboard shows (cloudinary://API_KEY:API_SECRET@CLOUD_NAME). */
export function cloudinaryConfig(v) {
  if (v.CLOUDINARY_CLOUD_NAME && v.CLOUDINARY_API_KEY && v.CLOUDINARY_API_SECRET) return { cloud: v.CLOUDINARY_CLOUD_NAME, key: v.CLOUDINARY_API_KEY, secret: v.CLOUDINARY_API_SECRET };
  if (v.CLOUDINARY_URL) {
    try { const u = new URL(v.CLOUDINARY_URL); if (u.protocol === 'cloudinary:' && u.username && u.password && u.hostname) return { cloud: u.hostname, key: decodeURIComponent(u.username), secret: decodeURIComponent(u.password) }; } catch { /* falls through */ }
  }
  return null;
}
