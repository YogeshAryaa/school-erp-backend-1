import mongoose from 'mongoose';

const { ObjectId } = mongoose.Schema.Types;
export const CATEGORIES = ['housekeeping', 'helper', 'maintenance', 'hygiene', 'general'];
export const PRIORITIES = ['low', 'normal', 'high', 'critical'];
const base = { schoolId: { type: ObjectId, ref: 'School', required: true } };
const checklistItem = { _id: false, label: { type: String, required: true, maxlength: 150 }, required: { type: Boolean, default: true }, done: { type: Boolean, default: false }, doneAt: Date };

const template = new mongoose.Schema({ ...base, name: { type: String, required: true, trim: true, maxlength: 100 }, category: { type: String, enum: CATEGORIES, required: true }, description: { type: String, maxlength: 1000, default: '' },
  checklist: { type: [{ _id: false, label: { type: String, required: true, maxlength: 150 }, required: { type: Boolean, default: true } }], default: [] }, defaultPriority: { type: String, enum: PRIORITIES, default: 'normal' },
  estimatedMinutes: { type: Number, min: 1, max: 1440 }, requiresVerification: { type: Boolean, default: true }, evidenceRequired: { type: Boolean, default: false }, status: { type: String, enum: ['active', 'archived'], default: 'active' } }, { timestamps: true });
template.index({ schoolId: 1, name: 1 }, { unique: true });
export const TaskTemplate = mongoose.models.TaskTemplate || mongoose.model('TaskTemplate', template);

const task = new mongoose.Schema({ ...base, templateId: { type: ObjectId, default: null }, scheduleId: { type: ObjectId, default: null }, occurrenceDate: Date,
  title: { type: String, required: true, trim: true, maxlength: 150 }, description: { type: String, maxlength: 2000, default: '' }, category: { type: String, enum: CATEGORIES, required: true }, priority: { type: String, enum: PRIORITIES, default: 'normal' },
  locationId: { type: ObjectId, ref: 'Location', default: null }, assigneeStaffId: { type: ObjectId, ref: 'Staff', default: null }, assigneeDepartmentId: { type: ObjectId, ref: 'Department', default: null }, reportedByStaffId: { type: ObjectId, ref: 'Staff', default: null },
  dueAt: { type: Date, required: true }, status: { type: String, enum: ['open', 'in_progress', 'paused', 'completed', 'verified', 'cancelled'], default: 'open' },
  requiresVerification: { type: Boolean, default: true }, evidenceRequired: { type: Boolean, default: false }, checklist: { type: [checklistItem], default: [] },
  startedAt: Date, completedAt: Date, completionNotes: String, verifiedAt: Date, verifiedBy: ObjectId, verificationResult: { type: String, enum: ['pass', 'fail'] }, verificationNotes: String, reopenCount: { type: Number, default: 0 },
  escalatedAt: Date, escalatedTo: [ObjectId], createdBy: { type: ObjectId, required: true } }, { timestamps: true });
task.index({ schoolId: 1, status: 1, dueAt: 1 });
task.index({ schoolId: 1, assigneeStaffId: 1, status: 1 });
task.index({ schoolId: 1, assigneeDepartmentId: 1, status: 1 });
task.index({ scheduleId: 1, occurrenceDate: 1 }, { unique: true, partialFilterExpression: { scheduleId: { $type: 'objectId' } }, name: 'one_task_per_schedule_occurrence' });
export const Task = mongoose.models.Task || mongoose.model('Task', task);

// Append-only task history: who did what, when.
const event = new mongoose.Schema({ ...base, taskId: { type: ObjectId, required: true }, type: { type: String, required: true }, fromStatus: String, toStatus: String, by: { type: ObjectId, default: null }, note: { type: String, maxlength: 1000 } }, { timestamps: { createdAt: 'at', updatedAt: false } });
event.index({ taskId: 1, at: 1 });
export const TaskEvent = mongoose.models.TaskEvent || mongoose.model('TaskEvent', event);

const schedule = new mongoose.Schema({ ...base, templateId: { type: ObjectId, default: null }, title: { type: String, required: true, maxlength: 150 }, description: { type: String, maxlength: 2000, default: '' }, category: { type: String, enum: CATEGORIES, required: true }, priority: { type: String, enum: PRIORITIES, default: 'normal' },
  locationId: { type: ObjectId, default: null }, assigneeStaffId: { type: ObjectId, default: null }, assigneeDepartmentId: { type: ObjectId, default: null },
  recurrence: { freq: { type: String, enum: ['daily', 'weekly', 'monthly'], required: true }, interval: { type: Number, default: 1, min: 1, max: 12 }, weekdays: { type: [Number], default: [] }, dayOfMonth: { type: Number, min: 1, max: 31 }, timeOfDay: { type: String, match: /^([01]\d|2[0-3]):[0-5]\d$/, required: true } },
  startDate: { type: Date, required: true }, endDate: { type: Date, default: null }, skipNonWorkingDays: { type: Boolean, default: true }, requiresVerification: { type: Boolean, default: true }, evidenceRequired: { type: Boolean, default: false },
  checklist: { type: [{ _id: false, label: String, required: Boolean }], default: [] }, status: { type: String, enum: ['active', 'paused', 'ended'], default: 'active' }, lastGeneratedThrough: Date, createdBy: { type: ObjectId, required: true } }, { timestamps: true });
schedule.index({ schoolId: 1, status: 1 });
export const TaskSchedule = mongoose.models.TaskSchedule || mongoose.model('TaskSchedule', schedule);
