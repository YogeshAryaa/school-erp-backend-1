import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const hhmm = { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/, required: true };
const base = { schoolId: { type: ObjectId, ref: 'School', required: true } };

const shift = new mongoose.Schema({ ...base, name: { type: String, required: true, trim: true, maxlength: 60 }, code: { type: String, required: true, uppercase: true, trim: true, maxlength: 20 },
  startTime: hhmm, endTime: hhmm, breakMinutes: { type: Number, default: 0, min: 0, max: 240 }, status: { type: String, enum: ['active', 'archived'], default: 'active' } }, { timestamps: true });
shift.index({ schoolId: 1, code: 1 }, { unique: true });
export const Shift = mongoose.models.Shift || mongoose.model('Shift', shift);

const roster = new mongoose.Schema({ ...base, staffId: { type: ObjectId, ref: 'Staff', required: true }, shiftId: { type: ObjectId, ref: 'Shift', required: true },
  workDate: { type: Date, required: true }, // school-local date on which the shift STARTS (an overnight shift belongs to its start date)
  locationId: { type: ObjectId, ref: 'Location', default: null }, active: { type: Boolean, default: true },
  status: { type: String, enum: ['scheduled', 'covered', 'cancelled'], default: 'scheduled' }, coveringForRosterId: { type: ObjectId, default: null }, coveredByStaffId: { type: ObjectId, default: null }, reason: String, createdBy: { type: ObjectId, required: true } }, { timestamps: true });
roster.index({ schoolId: 1, staffId: 1, workDate: 1, shiftId: 1 }, { unique: true, partialFilterExpression: { active: true }, name: 'one_roster_per_staff_date_shift' });
roster.index({ schoolId: 1, workDate: 1, active: 1 });
export const DutyRoster = mongoose.models.DutyRoster || mongoose.model('DutyRoster', roster);

const attendance = new mongoose.Schema({ ...base, staffId: { type: ObjectId, ref: 'Staff', required: true }, rosterId: { type: ObjectId, default: null }, shiftId: { type: ObjectId, default: null },
  shiftKey: { type: String, required: true }, workDate: { type: Date, required: true }, // shiftKey = shiftId or 'none' (unscheduled work)
  checkInAt: Date, checkOutAt: Date, status: { type: String, enum: ['present', 'late', 'half_day', 'absent', 'on_leave'], required: true },
  lateMinutes: { type: Number, default: 0 }, earlyDepartureMinutes: { type: Number, default: 0 }, workedMinutes: { type: Number, default: null }, overtimeMinutes: { type: Number, default: 0 },
  unscheduled: { type: Boolean, default: false }, source: { type: String, enum: ['self', 'hr', 'system'], required: true }, recordedBy: { type: ObjectId, default: null },
  correctionCount: { type: Number, default: 0 }, lockedForPayroll: { type: Boolean, default: false } }, { timestamps: true });
attendance.index({ schoolId: 1, staffId: 1, workDate: 1, shiftKey: 1 }, { unique: true }); // no duplicate check-ins for the same shift
attendance.index({ schoolId: 1, staffId: 1, checkOutAt: 1 });
attendance.index({ schoolId: 1, workDate: 1, status: 1 });
export const StaffAttendance = mongoose.models.StaffAttendance || mongoose.model('StaffAttendance', attendance);

const snap = { checkInAt: Date, checkOutAt: Date, status: String, lateMinutes: Number, workedMinutes: Number, overtimeMinutes: Number };
const correction = new mongoose.Schema({ ...base, attendanceId: { type: ObjectId, required: true }, staffId: { type: ObjectId, required: true }, before: snap, after: snap, reason: { type: String, required: true, maxlength: 300 }, actorId: { type: ObjectId, required: true } }, { timestamps: { createdAt: true, updatedAt: false } });
correction.index({ schoolId: 1, attendanceId: 1, createdAt: -1 });
export const StaffAttendanceCorrection = mongoose.models.StaffAttendanceCorrection || mongoose.model('StaffAttendanceCorrection', correction);

const leaveType = new mongoose.Schema({ ...base, code: { type: String, required: true, uppercase: true, trim: true, maxlength: 20 }, name: { type: String, required: true, trim: true, maxlength: 60 },
  paid: { type: Boolean, default: true }, annualAllowanceDays: { type: Number, default: null, min: 0, max: 366 }, halfDayAllowed: { type: Boolean, default: true }, status: { type: String, enum: ['active', 'archived'], default: 'active' } }, { timestamps: true });
leaveType.index({ schoolId: 1, code: 1 }, { unique: true });
export const LeaveType = mongoose.models.LeaveType || mongoose.model('LeaveType', leaveType);

// Balances are kept in half-days (integers). Used is moved only by guarded atomic updates.
const balance = new mongoose.Schema({ ...base, staffId: { type: ObjectId, required: true }, leaveTypeId: { type: ObjectId, required: true }, year: { type: Number, required: true },
  entitledHalf: { type: Number, required: true, min: 0 }, adjustedHalf: { type: Number, default: 0 }, usedHalf: { type: Number, default: 0, min: 0 } }, { timestamps: true });
balance.index({ schoolId: 1, staffId: 1, leaveTypeId: 1, year: 1 }, { unique: true });
export const LeaveBalance = mongoose.models.LeaveBalance || mongoose.model('LeaveBalance', balance);

const request = new mongoose.Schema({ ...base, staffId: { type: ObjectId, ref: 'Staff', required: true }, leaveTypeId: { type: ObjectId, ref: 'LeaveType', required: true },
  startDate: { type: Date, required: true }, endDate: { type: Date, required: true }, halfDay: { type: String, enum: ['none', 'first', 'second'], default: 'none' }, halfDays: { type: Number, required: true, min: 1 },
  reason: { type: String, maxlength: 500 }, status: { type: String, enum: ['pending', 'approved', 'rejected', 'cancelled'], default: 'pending' }, balanceApplied: { type: Boolean, default: false },
  requestedBy: { type: ObjectId, required: true }, decidedBy: ObjectId, decidedAt: Date, decisionNote: String, autoApproved: { type: Boolean, default: false } }, { timestamps: true });
request.index({ schoolId: 1, staffId: 1, startDate: 1 });
request.index({ schoolId: 1, status: 1, startDate: 1 });
export const LeaveRequest = mongoose.models.LeaveRequest || mongoose.model('LeaveRequest', request);
