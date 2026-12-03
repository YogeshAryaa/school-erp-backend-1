import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
export const AUDIENCE_GROUPS = ['parents', 'students', 'teachers', 'employees'];

const announcement = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  title: { type: String, required: true, trim: true, maxlength: 150 }, body: { type: String, required: true, trim: true, maxlength: 5000 },
  audience: { groups: { type: [{ type: String, enum: AUDIENCE_GROUPS }], validate: [(a) => a.length >= 1, 'Choose at least one audience group'] }, classIds: [ObjectId], sectionIds: [ObjectId] },
  status: { type: String, enum: ['draft', 'scheduled', 'publishing', 'published', 'archived'], default: 'draft' },
  publishAt: Date, publishedAt: Date, publishedBy: { type: ObjectId, ref: 'User' }, recipientCount: Number, createdBy: { type: ObjectId, ref: 'User', required: true },
}, { timestamps: true, optimisticConcurrency: true });
announcement.index({ schoolId: 1, status: 1, publishAt: 1 });
export const Announcement = mongoose.models.Announcement || mongoose.model('Announcement', announcement);
