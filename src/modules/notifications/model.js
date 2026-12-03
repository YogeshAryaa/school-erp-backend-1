import mongoose from 'mongoose';

const { ObjectId, Mixed } = mongoose.Schema.Types;

const notification = new mongoose.Schema({
  schoolId: { type: ObjectId, required: true }, userId: { type: ObjectId, ref: 'User', required: true },
  type: { type: String, required: true }, templateKey: String, title: { type: String, required: true, maxlength: 200 }, body: { type: String, maxlength: 1000 },
  data: { type: Mixed, default: undefined }, // opaque ids only (homeworkId, examId...), never personal data
  dedupeKey: { type: String, required: true }, readAt: { type: Date, default: null },
}, { timestamps: { createdAt: true, updatedAt: false } });
notification.index({ schoolId: 1, userId: 1, createdAt: -1 });
notification.index({ userId: 1, dedupeKey: 1 }, { unique: true });
export const Notification = mongoose.models.Notification || mongoose.model('Notification', notification);

// Outbox: business code enqueues; the job runner delivers with retries. Enqueueing never blocks or fails a business transaction.
const delivery = new mongoose.Schema({
  schoolId: { type: ObjectId, required: true }, userId: { type: ObjectId, required: true }, channel: { type: String, enum: ['email', 'sms'], required: true },
  to: { type: String, required: true }, templateKey: String, subject: String, body: { type: String, required: true },
  status: { type: String, enum: ['pending', 'sending', 'sent', 'dead'], default: 'pending' },
  attempts: { type: Number, default: 0 }, nextAttemptAt: { type: Date, default: () => new Date() }, claimedAt: Date, lastError: String, sentAt: Date,
  dedupeKey: { type: String, required: true },
}, { timestamps: true });
delivery.index({ userId: 1, channel: 1, dedupeKey: 1 }, { unique: true }); // retrying the business action cannot send twice
delivery.index({ status: 1, nextAttemptAt: 1 });
export const NotificationDelivery = mongoose.models.NotificationDelivery || mongoose.model('NotificationDelivery', delivery);
