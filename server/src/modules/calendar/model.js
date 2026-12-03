import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const schema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true },
  academicSessionId: { type: ObjectId, ref: 'AcademicSession', required: true },
  type: { type: String, enum: ['holiday', 'vacation', 'working_day', 'event', 'exam_period'], required: true },
  title: { type: String, required: true, trim: true, maxlength: 120 },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  status: { type: String, enum: ['active', 'archived'], default: 'active' },
}, { timestamps: true, optimisticConcurrency: true });
schema.index({ schoolId: 1, academicSessionId: 1, startDate: 1 });

export const CalendarEvent = mongoose.models.CalendarEvent || mongoose.model('CalendarEvent', schema);
