import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
/**
 * One row per stored picture (or per video LINK). The bytes live in the storage adapter, never in MongoDB; the row only keeps the key and facts about the file.
 * Which asset is "the" school logo or "the" student photo is decided by the pointer on the School or Student, so replacing one is a single atomic swap.
 */
const schema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  purpose: { type: String, enum: ['school_logo', 'student_photo', 'school_gallery', 'school_video'], required: true },
  ownerId: { type: ObjectId }, // the student for student_photo
  storageKey: { type: String }, // absent for video links
  mimeType: { type: String, enum: ['image/jpeg', 'image/png'] },
  sizeBytes: Number, width: Number, height: Number, sha256: String,
  caption: { type: String, trim: true, maxlength: 200 },
  externalUrl: { type: String, maxlength: 300 }, // school_video only: https link to a video host
  uploadedBy: { type: ObjectId, ref: 'User', required: true },
}, { timestamps: true });
schema.index({ schoolId: 1, purpose: 1, createdAt: -1 });
export const MediaAsset = mongoose.models.MediaAsset || mongoose.model('MediaAsset', schema);
