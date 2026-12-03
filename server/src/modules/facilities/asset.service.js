import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, assertSameSchoolRef, changedFields } from '../../shared/database/scoped.js';
import { schoolToday, addDays } from '../../shared/utils/dates.js';
import { recordAudit } from '../audit/service.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { Location } from '../locations/model.js';
import { Staff } from '../staff/model.js';
import { Asset, WorkOrder } from './model.js';

const OPEN = ['reported', 'triaged', 'assigned', 'inProgress', 'awaitingParts'];
const hist = (type, by, note) => ({ type, by, at: new Date(), note });
export async function listAssets(schoolId, q) {
  const extra = {};
  if (q.warrantyDays) { const today = schoolToday(await getSchoolTimezone(schoolId)); extra.warrantyExpiry = { $gte: today, $lte: addDays(today, Number(q.warrantyDays)) }; }
  const { items, meta } = await listScoped(Asset, schoolId, q, { filterFields: ['status', 'category', 'locationId'], searchFields: ['name', 'assetCode'], sortFields: ['assetCode', 'name', 'warrantyExpiry'], defaultSort: 'assetCode', extra });
  return { data: { assets: items }, meta };
}
export async function getAsset(schoolId, id) {
  const a = await getOr404(Asset, schoolId, id, 'Asset');
  return { data: { asset: a.toObject(), openWorkOrders: await WorkOrder.find({ schoolId, assetId: a._id, status: { $in: OPEN } }).select('orderNumber title status priority').lean() } };
}
async function refs(schoolId, body) {
  if (body.locationId) await assertSameSchoolRef(Location, schoolId, body.locationId, 'locationId', { status: 'active' });
  if (body.assignedToStaffId) await assertSameSchoolRef(Staff, schoolId, body.assignedToStaffId, 'assignedToStaffId', { status: 'active' });
}
export async function createAsset(schoolId, actorId, body, ctx) {
  await refs(schoolId, body);
  const a = await Asset.create({ ...body, schoolId, createdBy: actorId, history: [hist('created', actorId)] });
  await recordAudit(ctx, { schoolId, actorId, action: 'assets.create', resourceType: 'asset', resourceId: a._id, changes: { assetCode: a.assetCode } });
  return { data: { asset: a.toObject() } };
}
export async function updateAsset(schoolId, actorId, id, body, ctx) {
  const a = await getOr404(Asset, schoolId, id, 'Asset');
  if (['retired', 'disposed'].includes(a.status)) throw AppError.conflict('Retired or disposed assets are read-only.', 'INVALID_STATE_TRANSITION');
  await refs(schoolId, body);
  const before = a.toObject(); a.set(body);
  if ('assignedToStaffId' in body && String(before.assignedToStaffId ?? '') !== String(body.assignedToStaffId ?? '')) a.history.push(hist('assigned', actorId, `${before.assignedToStaffId ?? 'none'} -> ${body.assignedToStaffId ?? 'none'}`));
  await a.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'assets.update', resourceType: 'asset', resourceId: id, changes: changedFields(before, a.toObject(), ['name', 'category', 'locationId', 'warrantyExpiry', 'assignedToStaffId']) });
  return { data: { asset: a.toObject() } };
}
/** Retiring or disposing is final and needs a reason; an asset with open work cannot be written off. */
export async function endAsset(schoolId, actorId, id, { status, reason }, ctx) {
  const a = await getOr404(Asset, schoolId, id, 'Asset');
  if (['retired', 'disposed'].includes(a.status)) throw AppError.conflict('The asset has already been retired or disposed.', 'INVALID_STATE_TRANSITION');
  if (await WorkOrder.exists({ schoolId, assetId: a._id, status: { $in: OPEN } })) throw AppError.conflict('Open work orders exist for this asset.', 'HAS_ACTIVE_CHILDREN');
  const upd = await Asset.findOneAndUpdate({ _id: id, schoolId, status: { $in: ['active', 'inRepair'] } }, { $set: { status, endReason: reason, assignedToStaffId: null }, $push: { history: hist(status, actorId, reason) } }, { new: true });
  if (!upd) throw AppError.conflict('The asset changed concurrently.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: `assets.${status}`, resourceType: 'asset', resourceId: id, reason });
  return { data: { asset: upd.toObject() } };
}
/** Keeps the asset's repair status honest: in repair while any work order is being worked, otherwise active. */
export async function syncRepairState(schoolId, assetId) {
  if (!assetId) return;
  const working = await WorkOrder.exists({ schoolId, assetId, status: { $in: ['inProgress', 'awaitingParts'] } });
  await Asset.updateOne({ _id: assetId, schoolId, status: working ? 'active' : 'inRepair' }, { $set: { status: working ? 'inRepair' : 'active' } });
}
