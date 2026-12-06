import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { Location } from './model.js';
import { isValidParent } from './rules.js';

export const listLocations = async (schoolId, query) => {
  const { items, meta } = await listScoped(Location, schoolId, query, { filterFields: ['type', 'parentId', 'status'], searchFields: ['name', 'code'], sortFields: ['name', 'code', 'createdAt'], defaultSort: 'name' });
  return { data: { locations: items }, meta };
};

export async function createLocation(schoolId, actorId, body, ctx) {
  let parentType = null;
  if (body.parentId) {
    const parent = await Location.findOne({ _id: body.parentId, schoolId, status: 'active' }).lean();
    if (!parent) throw AppError.validation([{ location: 'body', path: 'parentId', message: 'Parent does not exist in this school' }]);
    parentType = parent.type;
  }
  if (!isValidParent(body.type, parentType)) throw AppError.validation([{ location: 'body', path: 'parentId', message: `A ${body.type} cannot be placed under ${parentType ?? 'the root'}` }]);
  const loc = await Location.create({ ...body, schoolId, parentId: body.parentId ?? null });
  await recordAudit(ctx, { schoolId, actorId, action: 'locations.create', resourceType: 'location', resourceId: loc._id, changes: { type: loc.type, code: loc.code } });
  return { data: { location: loc.toObject() } };
}

export async function updateLocation(schoolId, actorId, id, body, ctx) {
  const loc = await getOr404(Location, schoolId, id, 'Location');
  const before = loc.toObject();
  loc.set(body);
  await loc.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'locations.update', resourceType: 'location', resourceId: id, changes: changedFields(before, loc.toObject(), ['name', 'capacity']) });
  return { data: { location: loc.toObject() } };
}

export async function archiveLocation(schoolId, actorId, id, ctx) {
  const loc = await getOr404(Location, schoolId, id, 'Location');
  if (await Location.exists({ schoolId, parentId: loc._id, status: 'active' })) throw AppError.conflict('Archive child locations first.', 'HAS_ACTIVE_CHILDREN');
  loc.status = 'archived';
  await loc.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'locations.archive', resourceType: 'location', resourceId: id });
  return { data: { location: loc.toObject() } };
}
