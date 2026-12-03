import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { GradingScheme } from './model.js';
import { validateBands } from './rules.js';

const assertBands = (bands) => {
  const problems = validateBands(bands);
  if (problems.length) throw AppError.validation(problems.map((message) => ({ location: 'body', path: 'bands', message })));
};

export const listSchemes = async (schoolId, query) => {
  const { items, meta } = await listScoped(GradingScheme, schoolId, query, { filterFields: ['status'], searchFields: ['name'], sortFields: ['name', 'createdAt'], defaultSort: 'name' });
  return { data: { schemes: items }, meta };
};

async function clearDefault(schoolId, exceptId) {
  await GradingScheme.updateMany({ schoolId, isDefault: true, ...(exceptId && { _id: { $ne: exceptId } }) }, { $set: { isDefault: false } });
}

export async function createScheme(schoolId, actorId, body, ctx) {
  assertBands(body.bands);
  if (body.isDefault) await clearDefault(schoolId);
  const doc = await GradingScheme.create({ ...body, schoolId });
  await recordAudit(ctx, { schoolId, actorId, action: 'grading.create', resourceType: 'grading_scheme', resourceId: doc._id, changes: { name: doc.name } });
  return { data: { scheme: doc.toObject() } };
}

/** Schemes referenced by published results will be versioned in Phase F; until then edits are audited with before/after. */
export async function updateScheme(schoolId, actorId, id, body, ctx) {
  const doc = await getOr404(GradingScheme, schoolId, id, 'Grading scheme');
  if (body.bands) assertBands(body.bands);
  if (body.isDefault) await clearDefault(schoolId, doc._id);
  const before = doc.toObject();
  doc.set(body);
  await doc.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'grading.update', resourceType: 'grading_scheme', resourceId: id, changes: changedFields(before, doc.toObject(), ['name', 'bands', 'passPercentage', 'isDefault']) });
  return { data: { scheme: doc.toObject() } };
}

export async function archiveScheme(schoolId, actorId, id, ctx) {
  const doc = await getOr404(GradingScheme, schoolId, id, 'Grading scheme');
  if (doc.isDefault) throw AppError.conflict('Choose another default scheme before archiving this one.', 'IS_DEFAULT');
  doc.status = 'archived';
  await doc.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'grading.archive', resourceType: 'grading_scheme', resourceId: id });
  return { data: { scheme: doc.toObject() } };
}
