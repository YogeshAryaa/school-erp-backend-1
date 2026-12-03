import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const approval = (required) => ({ required: { type: Boolean, default: required } });

const settingsSchema = new mongoose.Schema({
  schoolId: { type: ObjectId, ref: 'School', required: true, unique: true },
  calendar: { weeklyOffDays: { type: [Number], default: [0] } }, // 0 = Sunday
  attendance: {
    lateAfterMinutes: { type: Number, default: 15 },
    minimumPercentage: { type: Number, default: 75 },
    autoLockAfterHours: { type: Number, default: 24 },
    correctionWindowDays: { type: Number, default: 7 },
  },
  fees: {
    dueDayOfMonth: { type: Number, default: 10 },
    lateFee: { enabled: { type: Boolean, default: false }, flatPaise: { type: Number, default: 0 }, graceDays: { type: Number, default: 0 } },
  },
  documents: { admissionRequired: { type: [{ _id: false, code: String, label: String, mandatory: Boolean }], default: [] } },
  hr: {
    lateGraceMinutes: { type: Number, default: 10 }, earlyDepartureGraceMinutes: { type: Number, default: 10 }, halfDayMinutes: { type: Number, default: 240 },
    overtimeEnabled: { type: Boolean, default: false }, overtimeAfterMinutes: { type: Number, default: 30 }, allowOverlappingLeave: { type: Boolean, default: false },
    checkInOpensBeforeMinutes: { type: Number, default: 120 },
  },
  tasks: { escalationAfterMinutes: { type: Number, default: 30 } },
  transport: { handoverRequiredUpToGrade: { type: Number, default: 5 }, unresolvedEscalationMinutes: { type: Number, default: 10 }, conductorRequired: { type: Boolean, default: true } },
  library: { loanDaysStudent: { type: Number, default: 14 }, loanDaysStaff: { type: Number, default: 30 }, maxLoansStudent: { type: Number, default: 2 }, maxLoansStaff: { type: Number, default: 5 }, maxRenewals: { type: Number, default: 2 }, finePerDayMinor: { type: Number, default: 100 }, blockOnPendingFines: { type: Boolean, default: true } },
  security: { visitorMaxHours: { type: Number, default: 8 } },
  portal: { studentCanViewFees: { type: Boolean, default: false }, lateSubmissionsAllowed: { type: Boolean, default: true } },
  notifications: { inApp: { type: Boolean, default: true }, email: { type: Boolean, default: true }, sms: { type: Boolean, default: false } },
  // Minimal approvals by default; stronger controls for sensitive operations.
  approvals: {
    refund: approval(true), feeConcession: approval(true), payrollRun: approval(true),
    resultCorrection: approval(true), leave: approval(false), attendanceCorrection: approval(false),
  },
}, { timestamps: true, optimisticConcurrency: true, minimize: false });

export const SchoolSettings = mongoose.models.SchoolSettings || mongoose.model('SchoolSettings', settingsSchema);
