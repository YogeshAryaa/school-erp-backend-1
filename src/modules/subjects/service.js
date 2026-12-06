import { getOr404, listScoped, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { Subject } from './model.js';

export const listSubjects = async (schoolId, query) => {
  const { items, meta } = await listScoped(Subject, schoolId, query, { filterFields: ['category', 'status'], searchFields: ['name', 'code'], sortFields: ['name', 'code'], defaultSort: 'name' });
  return { data: { subjects: items }, meta };
};
export async function createSubject(schoolId, actorId, body, ctx) {
  const doc = await Subject.create({ ...body, schoolId });
  await recordAudit(ctx, { schoolId, actorId, action: 'subjects.create', resourceType: 'subject', resourceId: doc._id, changes: { code: doc.code } });
  return { data: { subject: doc.toObject() } };
}
export async function updateSubject(schoolId, actorId, id, body, ctx) {
  const doc = await getOr404(Subject, schoolId, id, 'Subject');
  const before = doc.toObject();
  doc.set(body);
  await doc.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'subjects.update', resourceType: 'subject', resourceId: id, changes: changedFields(before, doc.toObject(), ['name', 'category']) });
  return { data: { subject: doc.toObject() } };
}
export async function archiveSubject(schoolId, actorId, id, ctx) {
  const doc = await getOr404(Subject, schoolId, id, 'Subject');
  doc.status = 'archived';
  await doc.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'subjects.archive', resourceType: 'subject', resourceId: id });
  return { data: { subject: doc.toObject() } };
}
