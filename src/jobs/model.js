import mongoose from 'mongoose';

const lock = new mongoose.Schema({ name: { type: String, required: true, unique: true }, lockedUntil: { type: Date, required: true }, holder: String });
export const JobLock = mongoose.models.JobLock || mongoose.model('JobLock', lock);
const state = new mongoose.Schema({ name: { type: String, required: true, unique: true }, lastRunAt: Date, lastResult: mongoose.Schema.Types.Mixed, lastError: String });
export const JobState = mongoose.models.JobState || mongoose.model('JobState', state);
