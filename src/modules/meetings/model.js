import mongoose from 'mongoose';
import { EVENT_STATUSES, BOOKING_STATUSES, MODES } from './rules.js';

const { ObjectId } = mongoose.Schema.Types;
const base = { schoolId: { type: ObjectId, ref: 'School', required: true } };
const hist = { type: [{ _id: false, status: String, by: ObjectId, at: Date, note: String }], default: [] };

const event = new mongoose.Schema({ ...base,
  title: { type: String, required: true, trim: true, maxlength: 120 }, description: { type: String, maxlength: 1000 },
  academicSessionId: { type: ObjectId, ref: 'AcademicSession', default: null },
  classIds: { type: [ObjectId], default: [] }, // empty = every class
  startDate: { type: Date, required: true }, endDate: { type: Date, required: true },
  slotMinutes: { type: Number, required: true, min: 5, max: 60 }, mode: { type: String, enum: MODES, default: 'in_person' }, location: { type: String, maxlength: 120 }, meetingLink: { type: String, maxlength: 300 },
  bookingOpensAt: Date, bookingClosesAt: Date, maxBookingsPerStudent: { type: Number, min: 1, max: 20, default: 5 }, cancelCutoffHours: { type: Number, min: 0, max: 168, default: 2 },
  status: { type: String, enum: EVENT_STATUSES, default: 'draft' }, history: hist, createdBy: { type: ObjectId, required: true },
}, { timestamps: true, optimisticConcurrency: true });
event.index({ schoolId: 1, status: 1, startDate: -1 });
export const MeetingEvent = mongoose.models.MeetingEvent || mongoose.model('MeetingEvent', event);

const slot = new mongoose.Schema({ ...base, eventId: { type: ObjectId, required: true }, staffId: { type: ObjectId, ref: 'Staff', required: true },
  startsAt: { type: Date, required: true }, endsAt: { type: Date, required: true }, status: { type: String, enum: ['open', 'booked'], default: 'open' }, bookingId: { type: ObjectId, default: null },
}, { timestamps: true });
slot.index({ schoolId: 1, eventId: 1, staffId: 1, startsAt: 1 }, { unique: true }); slot.index({ schoolId: 1, eventId: 1, status: 1, startsAt: 1 });
export const MeetingSlot = mongoose.models.MeetingSlot || mongoose.model('MeetingSlot', slot);

const outcome = new mongoose.Schema({ summary: { type: String, maxlength: 2000 }, actionItems: { type: [{ _id: false, text: { type: String, maxlength: 300 }, owner: { type: String, enum: ['parent', 'teacher', 'school'] } }], default: [] }, by: ObjectId, at: Date }, { _id: false });
const booking = new mongoose.Schema({ ...base, eventId: { type: ObjectId, required: true }, slotId: { type: ObjectId, required: true }, staffId: { type: ObjectId, required: true }, studentId: { type: ObjectId, required: true },
  startsAt: { type: Date, required: true }, endsAt: { type: Date, required: true }, bookedBy: { type: ObjectId, required: true }, onBehalf: { type: Boolean, default: false }, topic: { type: String, maxlength: 300 },
  status: { type: String, enum: BOOKING_STATUSES, default: 'booked' }, history: hist, outcome: { type: outcome, default: undefined },
  cancelledBy: ObjectId, cancelReason: String, cancelledAt: Date,
}, { timestamps: true });
// A student can hold only one live booking with a given teacher in an event.
booking.index({ schoolId: 1, eventId: 1, studentId: 1, staffId: 1 }, { unique: true, partialFilterExpression: { status: 'booked' }, name: 'one_live_booking_per_teacher' });
booking.index({ schoolId: 1, studentId: 1, status: 1, startsAt: 1 }); booking.index({ schoolId: 1, staffId: 1, status: 1, startsAt: 1 }); booking.index({ schoolId: 1, eventId: 1, status: 1 });
export const MeetingBooking = mongoose.models.MeetingBooking || mongoose.model('MeetingBooking', booking);
