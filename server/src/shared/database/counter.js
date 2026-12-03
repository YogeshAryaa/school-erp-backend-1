import mongoose from 'mongoose';

const schema = new mongoose.Schema({ schoolId: { type: mongoose.Schema.Types.ObjectId, required: true }, key: { type: String, required: true }, seq: { type: Number, default: 0 } });
schema.index({ schoolId: 1, key: 1 }, { unique: true });
const Counter = mongoose.models.Counter || mongoose.model('Counter', schema);

/** Atomic per-school sequence (application numbers, admission numbers). Gaps are possible after failed creates; duplicates are not. */
export async function nextSequence(schoolId, key) {
  const doc = await Counter.findOneAndUpdate({ schoolId, key }, { $inc: { seq: 1 } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
  return doc.seq;
}
export const pad = (n, width = 5) => String(n).padStart(width, '0');
export { Counter };
