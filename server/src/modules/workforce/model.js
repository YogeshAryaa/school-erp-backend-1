import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
const base = { schoolId: { type: ObjectId, ref: 'School', required: true } };
const log = { type: [{ _id: false, status: String, by: ObjectId, at: Date, note: String }], default: [] };

const vacancy = new mongoose.Schema({ ...base, title: { type: String, required: true, trim: true, maxlength: 120 }, departmentId: ObjectId, jobRoleId: { type: ObjectId, required: true }, openings: { type: Number, required: true, min: 1, max: 100 }, filledCount: { type: Number, default: 0, min: 0 },
  description: { type: String, maxlength: 3000 }, requirements: { type: String, maxlength: 2000 }, closesOn: Date, status: { type: String, enum: ['draft', 'open', 'closed', 'filled'], default: 'draft' }, createdBy: { type: ObjectId, required: true } }, { timestamps: true });
vacancy.index({ schoolId: 1, status: 1, closesOn: 1 });
export const Vacancy = mongoose.models.Vacancy || mongoose.model('Vacancy', vacancy);

const application = new mongoose.Schema({ ...base, vacancyId: { type: ObjectId, required: true }, candidate: { firstName: { type: String, required: true, trim: true, maxlength: 60 }, lastName: { type: String, required: true, trim: true, maxlength: 60 }, email: { type: String, lowercase: true, trim: true, maxlength: 254 }, phone: { type: String, maxlength: 20 }, qualifications: { type: String, maxlength: 500 }, experienceYears: { type: Number, min: 0, max: 60 } },
  documentIds: { type: [ObjectId], default: [] }, interviews: { type: [{ scheduledAt: Date, mode: { type: String, enum: ['in_person', 'phone', 'video'] }, panelStaffIds: [ObjectId], result: { type: String, enum: ['recommend', 'hold', 'reject'] }, notes: { type: String, maxlength: 1000 }, recordedBy: ObjectId, recordedAt: Date }], default: [] },
  decision: { outcome: String, reason: String, by: ObjectId, at: Date }, status: { type: String, enum: ['received', 'screening', 'interview', 'offered', 'hired', 'rejected', 'withdrawn'], default: 'received' }, hiredStaffId: ObjectId, history: log, createdBy: { type: ObjectId, required: true } }, { timestamps: true, optimisticConcurrency: true });
application.index({ schoolId: 1, vacancyId: 1, status: 1 }); application.index({ schoolId: 1, vacancyId: 1, 'candidate.email': 1 }, { unique: true, partialFilterExpression: { 'candidate.email': { $type: 'string' } }, name: 'one_application_per_candidate_per_vacancy' });
export const RecruitmentApplication = mongoose.models.RecruitmentApplication || mongoose.model('RecruitmentApplication', application);

const onboarding = new mongoose.Schema({ ...base, staffId: { type: ObjectId, required: true }, checklist: [{ _id: false, code: String, label: String, required: { type: Boolean, default: true }, done: { type: Boolean, default: false }, doneAt: Date, doneBy: ObjectId }], assignedTo: ObjectId, dueDate: Date, completedAt: Date, blockedReason: String,
  status: { type: String, enum: ['pending', 'inProgress', 'completed', 'blocked'], default: 'pending' }, active: { type: Boolean, default: true }, createdBy: { type: ObjectId, required: true } }, { timestamps: true });
onboarding.index({ schoolId: 1, staffId: 1 }, { unique: true, partialFilterExpression: { active: true }, name: 'one_active_onboarding_per_staff' });
export const OnboardingCase = mongoose.models.OnboardingCase || mongoose.model('OnboardingCase', onboarding);

const exit = new mongoose.Schema({ ...base, staffId: { type: ObjectId, required: true }, exitType: { type: String, enum: ['resignation', 'termination', 'retirement', 'contract_end', 'other'], required: true }, effectiveDate: { type: Date, required: true }, restrictedReason: { type: String, maxlength: 1000 },
  clearanceItems: [{ _id: false, code: String, label: String, cleared: { type: Boolean, default: false }, clearedBy: ObjectId, clearedAt: Date, note: String }], accessRevokedAt: Date, status: { type: String, enum: ['initiated', 'clearancePending', 'approved', 'completed', 'cancelled'], default: 'initiated' },
  initiatedBy: { type: ObjectId, required: true }, approvedBy: ObjectId, approvedAt: Date, active: { type: Boolean, default: true }, history: log }, { timestamps: true, optimisticConcurrency: true });
exit.index({ schoolId: 1, staffId: 1 }, { unique: true, partialFilterExpression: { active: true }, name: 'one_active_exit_per_staff' });
export const ExitCase = mongoose.models.ExitCase || mongoose.model('ExitCase', exit);

const review = new mongoose.Schema({ ...base, staffId: { type: ObjectId, required: true }, reviewPeriod: { type: String, required: true, maxlength: 30 }, reviewerStaffId: { type: ObjectId, required: true }, goals: [{ _id: false, title: { type: String, maxlength: 150 }, outcome: { type: String, maxlength: 300 } }],
  feedback: { type: String, maxlength: 3000 }, trainingNeeds: { type: String, maxlength: 500 }, status: { type: String, enum: ['draft', 'submitted', 'acknowledged'], default: 'draft' }, submittedAt: Date, acknowledgedAt: Date, createdBy: { type: ObjectId, required: true } }, { timestamps: true });
review.index({ schoolId: 1, staffId: 1, reviewPeriod: 1 }, { unique: true });
export const StaffReview = mongoose.models.StaffReview || mongoose.model('StaffReview', review);

const training = new mongoose.Schema({ ...base, staffId: { type: ObjectId, required: true }, courseName: { type: String, required: true, trim: true, maxlength: 120 }, provider: { type: String, trim: true, maxlength: 100 }, completedAt: { type: Date, required: true }, expiresAt: Date, expiryReminderAt: Date, notes: { type: String, maxlength: 300 }, recordedBy: { type: ObjectId, required: true } }, { timestamps: true });
training.index({ schoolId: 1, staffId: 1, completedAt: -1 }); training.index({ schoolId: 1, expiresAt: 1 });
export const TrainingRecord = mongoose.models.TrainingRecord || mongoose.model('TrainingRecord', training);
