import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { Section } from '../sections/model.js';
import { SchoolClass } from './model.js';

export const listClasses = async (schoolId, query) => {
  const q = { ...query, ...(query.gradeLevel !== undefined && { gradeLevel: Number(query.gradeLevel) }) };
  const { items, meta } = await listScoped(SchoolClass, schoolId, q, { filterFields: ['gradeLevel', 'status'], searchFields: ['name'], sortFields: ['gradeLevel', 'displayOrder', 'name'], defaultSort: 'gradeLevel' });
  return { data: { classes: items }, meta };
};

export async function createClass(schoolId, actorId, body, ctx) {
  const doc = await SchoolClass.create({ ...body, schoolId, displayOrder: body.displayOrder ?? body.gradeLevel });
  await recordAudit(ctx, { schoolId, actorId, action: 'classes.create', resourceType: 'class', resourceId: doc._id, changes: { name: doc.name, gradeLevel: doc.gradeLevel } });
  return { data: { class: doc.toObject() } };
}

/** Idempotent: creates "Class 1".."Class 12" only where missing. */
export async function bootstrapDefaults(schoolId, actorId, ctx) {
  const existing = new Set((await SchoolClass.find({ schoolId }).select('name').lean()).map((c) => c.name));
  const missing = Array.from({ length: 12 }, (_, i) => ({ name: `Class ${i + 1}`, gradeLevel: i + 1, displayOrder: i + 1, schoolId })).filter((c) => !existing.has(c.name));
  if (missing.length) await SchoolClass.insertMany(missing);
  await recordAudit(ctx, { schoolId, actorId, action: 'classes.bootstrap_defaults', resourceType: 'class', changes: { created: missing.length } });
  return { data: { created: missing.length, alreadyPresent: 12 - missing.length } };
}

export async function updateClass(schoolId, actorId, id, body, ctx) {
  const doc = await getOr404(SchoolClass, schoolId, id, 'Class');
  const before = doc.toObject();
  doc.set(body);
  await doc.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'classes.update', resourceType: 'class', resourceId: id, changes: changedFields(before, doc.toObject(), ['name', 'displayOrder']) });
  return { data: { class: doc.toObject() } };
}

export async function archiveClass(schoolId, actorId, id, ctx) {
  const doc = await getOr404(SchoolClass, schoolId, id, 'Class');
  if (await Section.exists({ schoolId, classId: doc._id, status: 'active' })) throw AppError.conflict('Archive this class\'s active sections first.', 'HAS_ACTIVE_CHILDREN');
  doc.status = 'archived';
  await doc.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'classes.archive', resourceType: 'class', resourceId: id });
  return { data: { class: doc.toObject() } };
}
