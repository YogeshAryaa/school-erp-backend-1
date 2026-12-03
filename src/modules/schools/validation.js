import { z } from 'zod';
import { language } from '../../shared/validation/common.js';

const tz = z.string().refine((v) => { try { new Intl.DateTimeFormat('en', { timeZone: v }); return true; } catch { return false; } }, 'Invalid IANA timezone');
const str = (n) => z.string().trim().min(1).max(n);

export const updateSchoolBody = z.object({
  name: str(150).optional(), timezone: tz.optional(), defaultLanguage: language.optional(), multiCampusEnabled: z.boolean().optional(),
  address: z.object({ line1: str(200).optional(), line2: str(200).optional(), city: str(80).optional(), state: str(80).optional(), pincode: z.string().regex(/^\d{6}$/, '6-digit PIN').optional() }).strict().optional(),
  contact: z.object({ phone: z.string().regex(/^\+?[0-9]{8,15}$/).optional(), email: z.string().email().max(254).optional(), website: z.string().url().max(200).optional() }).strict().optional(),
  branding: z.object({ primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use #RRGGBB').optional() }).strict().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one field');

const flag = z.object({ required: z.boolean() }).strict();
export const updateSettingsBody = z.object({
  calendar: z.object({ weeklyOffDays: z.array(z.number().int().min(0).max(6)).max(6).refine((a) => new Set(a).size === a.length, 'Duplicate days') }).strict().optional(),
  attendance: z.object({
    lateAfterMinutes: z.number().int().min(0).max(240).optional(), minimumPercentage: z.number().min(0).max(100).optional(),
    autoLockAfterHours: z.number().int().min(1).max(720).optional(), correctionWindowDays: z.number().int().min(0).max(90).optional(),
  }).strict().optional(),
  fees: z.object({
    dueDayOfMonth: z.number().int().min(1).max(28).optional(),
    lateFee: z.object({ enabled: z.boolean().optional(), flatPaise: z.number().int().min(0).max(10_000_000).optional(), graceDays: z.number().int().min(0).max(60).optional() }).strict().optional(),
  }).strict().optional(),
  documents: z.object({
    admissionRequired: z.array(z.object({ code: z.string().regex(/^[a-z0-9_]{2,40}$/), label: str(80), mandatory: z.boolean() }).strict()).max(30)
      .refine((a) => new Set(a.map((d) => d.code)).size === a.length, 'Duplicate document codes'),
  }).strict().optional(),
  hr: z.object({ lateGraceMinutes: z.number().int().min(0).max(120).optional(), earlyDepartureGraceMinutes: z.number().int().min(0).max(120).optional(), halfDayMinutes: z.number().int().min(30).max(720).optional(),
    overtimeEnabled: z.boolean().optional(), overtimeAfterMinutes: z.number().int().min(0).max(240).optional(), allowOverlappingLeave: z.boolean().optional(), checkInOpensBeforeMinutes: z.number().int().min(0).max(360).optional() }).strict().optional(),
  transport: z.object({ handoverRequiredUpToGrade: z.number().int().min(0).max(12).optional(), unresolvedEscalationMinutes: z.number().int().min(1).max(120).optional(), conductorRequired: z.boolean().optional() }).strict().optional(),
  tasks: z.object({ escalationAfterMinutes: z.number().int().min(5).max(1440).optional() }).strict().optional(),
  library: z.object({ loanDaysStudent: z.number().int().min(1).max(90).optional(), loanDaysStaff: z.number().int().min(1).max(180).optional(), maxLoansStudent: z.number().int().min(1).max(20).optional(), maxLoansStaff: z.number().int().min(1).max(50).optional(), maxRenewals: z.number().int().min(0).max(10).optional(), finePerDayMinor: z.number().int().min(0).max(100000).optional(), blockOnPendingFines: z.boolean().optional() }).strict().optional(),
  security: z.object({ visitorMaxHours: z.number().int().min(1).max(24).optional() }).strict().optional(),
  portal: z.object({ studentCanViewFees: z.boolean().optional(), lateSubmissionsAllowed: z.boolean().optional() }).strict().optional(),
  notifications: z.object({ inApp: z.boolean().optional(), email: z.boolean().optional(), sms: z.boolean().optional() }).strict().optional(),
  approvals: z.object({ refund: flag.optional(), feeConcession: flag.optional(), payrollRun: flag.optional(), resultCorrection: flag.optional(), leave: flag.optional(), attendanceCorrection: flag.optional() }).strict().optional(),
}).strict().refine((v) => Object.keys(v).length > 0, 'Provide at least one section');
