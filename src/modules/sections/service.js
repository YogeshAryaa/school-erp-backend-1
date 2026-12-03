import { getOr404, listScoped, assertSameSchoolRef, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { requireOpenSession } from '../academicSessions/service.js';
import { SchoolClass } from '../classes/model.js';
import { Location } from '../locations/model.js';
import { Section } from './model.js';

export const listSections = async (schoolId, query) => {
  const { items, meta } = await listScoped(Section, schoolId, query, { filterFields: ['academicSessionId', 'classId', 'status'], searchFields: ['name'], sortFields: ['name', 'createdAt'], defaultSort: 'name' });
  return { data: { sections: items }, meta };
};

export async function createSection(schoolId, actorId, body, ctx) {
  await requireOpenSession(schoolId, body.academicSessionId);
  await assertSameSchoolRef(SchoolClass, schoolId, body.classId, 'classId', { status: 'active' });
  if (body.roomId) await assertSameSchoolRef(Location, schoolId, body.roomId, 'roomId', { type: 'room', status: 'active' });
  const doc = await Section.create({ ...body, schoolId, roomId: body.roomId ?? null });
  await recordAudit(ctx, { schoolId, actorId, action: 'sections.create', resourceType: 'section', resourceId: doc._id, changes: { name: doc.name, classId: String(doc.classId) } });
  return { data: { section: doc.toObject() } };
}

export async function updateSection(schoolId, actorId, id, body, ctx) {
  const doc = await getOr404(Section, schoolId, id, 'Section');
  await requireOpenSession(schoolId, doc.academicSessionId);
  if (body.roomId) await assertSameSchoolRef(Location, schoolId, body.roomId, 'roomId', { type: 'room', status: 'active' });
  const before = doc.toObject();
  doc.set(body);
  await doc.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'sections.update', resourceType: 'section', resourceId: id, changes: changedFields(before, doc.toObject(), ['name', 'capacity', 'roomId']) });
  return { data: { section: doc.toObject() } };
}

export async function archiveSection(schoolId, actorId, id, ctx) {
  const doc = await getOr404(Section, schoolId, id, 'Section');
  await requireOpenSession(schoolId, doc.academicSessionId);
  doc.status = 'archived';
  await doc.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'sections.archive', resourceType: 'section', resourceId: id });
  return { data: { section: doc.toObject() } };
}
