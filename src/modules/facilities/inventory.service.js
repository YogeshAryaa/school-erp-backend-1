import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { hasPermission } from '../permissions/service.js';
import { InventoryItem, InventoryTransaction, WorkOrder } from './model.js';
import { NEEDS_REASON, stockDelta } from './rules.js';

export const listItems = async (schoolId, q) => {
  const extra = q.lowStock ? { $expr: { $lte: ['$stock', '$reorderLevel'] }, status: 'active' } : {};
  const { items, meta } = await listScoped(InventoryItem, schoolId, q, { filterFields: ['status', 'category'], searchFields: ['name', 'itemCode'], sortFields: ['name', 'itemCode', 'stock'], defaultSort: 'name', extra });
  return { data: { items: items.map((i) => ({ ...i, lowStock: i.stock <= i.reorderLevel })) }, meta };
};
export async function createItem(schoolId, actorId, body, ctx) {
  const i = await InventoryItem.create({ ...body, schoolId, stock: 0, createdBy: actorId }); // opening stock is a transaction, never a field
  await recordAudit(ctx, { schoolId, actorId, action: 'inventory_items.create', resourceType: 'inventory_item', resourceId: i._id, changes: { itemCode: i.itemCode } });
  return { data: { item: i.toObject() } };
}
export async function updateItem(schoolId, actorId, id, body, ctx) {
  const i = await getOr404(InventoryItem, schoolId, id, 'Item'); const before = i.toObject(); i.set(body); await i.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'inventory_items.update', resourceType: 'inventory_item', resourceId: id, changes: changedFields(before, i.toObject(), ['name', 'category', 'reorderLevel']) });
  return { data: { item: i.toObject() } };
}
export async function archiveItem(schoolId, actorId, id, ctx) {
  const i = await InventoryItem.findOneAndUpdate({ _id: id, schoolId, status: 'active', stock: 0 }, { $set: { status: 'archived' } }, { new: true });
  if (!i) { const e = await getOr404(InventoryItem, schoolId, id, 'Item'); throw AppError.conflict(e.stock > 0 ? 'Items with stock cannot be archived. Issue or write off the stock first.' : 'The item is already archived.', e.stock > 0 ? 'HAS_STOCK' : 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action: 'inventory_items.archive', resourceType: 'inventory_item', resourceId: id });
  return { data: { item: i.toObject() } };
}
/**
 * Posts one stock movement. The stock change is a guarded atomic update (an issue only applies if enough stock exists, so stock can
 * never go negative even under concurrency); the append-only row records the balance after. A repeated eventKey returns the original.
 * If the row cannot be written the stock change is undone.
 */
export async function postTransaction(schoolId, actorId, body, ctx, access) {
  if (access && NEEDS_REASON.includes(body.transactionType) && !hasPermission(access.grants, 'inventory.transactions.adjust')) throw AppError.forbidden('Adjustments and write-offs need the adjust permission.');
  if (body.eventKey) { const prior = await InventoryTransaction.findOne({ schoolId, eventKey: body.eventKey }).lean(); if (prior) return { data: { transaction: prior, replayed: true } }; }
  if (body.referenceType === 'work_order' && !(await WorkOrder.exists({ _id: body.referenceId, schoolId }))) throw AppError.validation([{ location: 'body', path: 'referenceId', message: 'Work order does not exist in this school' }]);
  const delta = stockDelta(body.transactionType, body.quantity);
  const upd = await InventoryItem.findOneAndUpdate({ _id: body.itemId, schoolId, status: 'active', ...(delta < 0 && { stock: { $gte: body.quantity } }) }, { $inc: { stock: delta } }, { new: true });
  if (!upd) {
    const item = await InventoryItem.findOne({ _id: body.itemId, schoolId }).lean();
    if (!item) throw AppError.validation([{ location: 'body', path: 'itemId', message: 'Item does not exist in this school' }]);
    if (item.status !== 'active') throw AppError.conflict('The item is archived.', 'INVALID_STATE_TRANSITION');
    throw AppError.conflict(`Not enough stock: ${item.stock} ${item.unit} available.`, 'INSUFFICIENT_STOCK');
  }
  let row;
  try { row = await InventoryTransaction.create({ ...body, schoolId, balanceAfter: upd.stock, recordedBy: actorId, occurredAt: new Date() }); }
  catch (err) {
    await InventoryItem.updateOne({ _id: body.itemId, schoolId }, { $inc: { stock: -delta } });
    if (err.code === 11000 && body.eventKey) return { data: { transaction: await InventoryTransaction.findOne({ schoolId, eventKey: body.eventKey }).lean(), replayed: true } };
    throw err;
  }
  await recordAudit(ctx, { schoolId, actorId, action: `inventory.${body.transactionType}`, resourceType: 'inventory_item', resourceId: body.itemId, reason: body.reason, changes: { quantity: body.quantity, balanceAfter: upd.stock } });
  return { data: { transaction: row.toObject(), replayed: false, lowStock: upd.stock <= upd.reorderLevel } };
}
export async function listTransactions(schoolId, q) {
  const extra = { ...((q.from || q.to) && { occurredAt: { ...(q.from && { $gte: q.from }), ...(q.to && { $lte: new Date(q.to.getTime() + 86399999) }) } }) };
  const { items, meta } = await listScoped(InventoryTransaction, schoolId, q, { filterFields: ['itemId', 'transactionType'], sortFields: ['occurredAt'], defaultSort: '-occurredAt', extra });
  return { data: { transactions: items }, meta };
}
