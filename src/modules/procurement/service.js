import mongoose from 'mongoose';
import { AppError } from '../../shared/errors/AppError.js';
import { escapeRegex, getOr404, listScoped } from '../../shared/database/scoped.js';
import { nextSequence, pad } from '../../shared/database/counter.js';
import { schoolToday } from '../../shared/utils/dates.js';
import { recordAudit } from '../audit/service.js';
import { getSchoolTimezone } from '../schools/timezone.js';
import { storeDocument } from '../documents/service.js';
import { Document, publicDoc } from '../documents/model.js';
import { Department } from '../departments/model.js';
import { InventoryItem, Asset } from '../facilities/model.js';
import { postTransaction } from '../facilities/inventory.service.js';
import { Account } from '../accounting/model.js';
import { createVoucher } from '../accounting/service.js';
import { sendEmail } from '../notifications/providers.js';
import { Vendor, Requisition, PurchaseOrder, GoodsReceipt, VendorInvoice, ProcurementSettings } from './model.js';
import * as R from './rules.js';

const bad = (path, message) => AppError.validation([{ location: 'body', path, message }]);
const stamp = (status, by, note) => ({ status, by, at: new Date(), ...(note && { note }) });
const oid = (id) => new mongoose.Types.ObjectId(String(id));
const codesOf = (grants) => new Set(grants.map((g) => g.code));

// ====================================================================== settings
export async function loadSettings(schoolId) {
  const s = (await ProcurementSettings.findOne({ schoolId }).lean()) ?? {};
  return { approvalTiers: s.approvalTiers?.length ? s.approvalTiers : R.DEFAULT_TIERS, poToleranceBp: s.poToleranceBp ?? 1000, priceToleranceBp: s.priceToleranceBp ?? 0, totalToleranceMinor: s.totalToleranceMinor ?? 100, accounting: s.accounting ?? null, isDefault: !s.approvalTiers?.length };
}
export async function getSettings(schoolId) { return { data: { settings: await loadSettings(schoolId) } }; }
export async function updateSettings(schoolId, actorId, body, ctx) {
  if (body.approvalTiers) { const p = R.tierProblems(body.approvalTiers); if (p) throw bad('approvalTiers', p); }
  if (body.accounting) {
    const ids = Object.values(body.accounting); const found = await Account.find({ schoolId, _id: { $in: ids }, isGroup: false, status: 'active' }).select('type control cashBank').lean();
    if (found.length !== new Set(ids.map(String)).size) throw bad('accounting', 'Every account must be an active, postable account of this school');
    const a = body.accounting; const byId = new Map(found.map((f) => [String(f._id), f]));
    if (byId.get(String(a.payableAccountId)).control !== 'payable') throw bad('accounting.payableAccountId', 'Must be a payables control account');
    if (byId.get(String(a.defaultExpenseAccountId)).type !== 'expense') throw bad('accounting.defaultExpenseAccountId', 'Must be an expenditure account');
    if (a.bankAccountId && !byId.get(String(a.bankAccountId)).cashBank) throw bad('accounting.bankAccountId', 'Must be a cash or bank account');
  }
  const { accounting, ...rest } = body;
  await ProcurementSettings.updateOne({ schoolId }, { $set: { ...rest, ...(accounting !== undefined && { accounting: accounting ?? undefined }), updatedBy: actorId }, $setOnInsert: { schoolId } }, { upsert: true });
  await recordAudit(ctx, { schoolId, actorId, action: 'procurement.settings.update', resourceType: 'procurement_settings', changes: body });
  return getSettings(schoolId);
}

// ====================================================================== vendors
const publicVendor = (v, canBank) => { const { bank, ...rest } = v; return { ...rest, hasBank: Boolean(bank), ...(canBank && bank && { bank }) }; };
export async function listVendors(schoolId, q) {
  const extra = { ...(q.category && { categories: q.category }) };
  const { items, meta } = await listScoped(Vendor, schoolId, q, { filterFields: ['status'], searchFields: ['name', 'code', 'gstin'], sortFields: ['name', 'createdAt', 'code'], defaultSort: 'name', extra, select: '-bank' });
  return { data: { vendors: items.map((v) => ({ ...v, hasBank: undefined })) }, meta };
}
export async function getVendor(schoolId, actorId, canBank, id, ctx) {
  const v = await Vendor.findOne({ _id: id, schoolId }).select(canBank ? '+bank.accountNumber' : '').lean();
  if (!v) throw AppError.notFound('Vendor not found.');
  if (canBank && v.bank) await recordAudit(ctx, { schoolId, actorId, action: 'procurement.vendor.read_bank', resourceType: 'vendor', resourceId: id });
  return { data: { vendor: publicVendor(v, canBank) } };
}
async function vendorChecks(schoolId, body, selfId) {
  if (!R.gstinMatchesPan(body.gstin, body.pan)) throw bad('gstin', 'The PAN inside the GSTIN does not match the PAN given');
  if (body.name) {
    const dup = await Vendor.findOne({ schoolId, name: new RegExp(`^${escapeRegex(body.name)}$`, 'i'), ...(selfId && { _id: { $ne: selfId } }) }).select('code').lean();
    if (dup) throw AppError.conflict(`A vendor with this name already exists (${dup.code}).`, 'DUPLICATE_VENDOR');
  }
}
export async function createVendor(schoolId, actorId, body, ctx) {
  await vendorChecks(schoolId, body);
  const v = await Vendor.create({ ...body, schoolId, code: `V-${pad(await nextSequence(schoolId, 'vendor'))}`, createdBy: actorId });
  await recordAudit(ctx, { schoolId, actorId, action: 'procurement.vendor.create', resourceType: 'vendor', resourceId: v._id, changes: { code: v.code, name: v.name } });
  return { data: { vendor: publicVendor(v.toObject(), true) } };
}
export async function updateVendor(schoolId, actorId, id, body, ctx) {
  const v = await getOr404(Vendor, schoolId, id, 'Vendor');
  await vendorChecks(schoolId, { ...v.toObject(), ...body, name: body.name }, id);
  Object.assign(v, body); await v.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'procurement.vendor.update', resourceType: 'vendor', resourceId: id, changes: body });
  return { data: { vendor: publicVendor(v.toObject(), false) } };
}
export async function setVendorStatus(schoolId, actorId, id, { status, reason }, ctx) {
  if (status !== 'active' && !reason) throw bad('reason', 'A reason is needed to deactivate or block a vendor');
  const v = await Vendor.findOneAndUpdate({ _id: id, schoolId }, { $set: { status } }, { new: true }).select('-bank').lean();
  if (!v) throw AppError.notFound('Vendor not found.');
  await recordAudit(ctx, { schoolId, actorId, action: 'procurement.vendor.status', resourceType: 'vendor', resourceId: id, reason, changes: { status } });
  return { data: { vendor: v } };
}
export async function addVendorDocument(schoolId, actorId, id, file, category, ctx) { await getOr404(Vendor, schoolId, id, 'Vendor'); return storeDocument({ schoolId, actorId, ownerType: 'vendor', ownerId: id, category, file }, ctx); }
export async function listVendorDocuments(schoolId, id) { await getOr404(Vendor, schoolId, id, 'Vendor'); return { data: { documents: (await Document.find({ schoolId, ownerType: 'vendor', ownerId: id }).sort({ createdAt: -1 }).lean()).map(publicDoc) } }; }

// ====================================================================== requisitions
async function checkRequisitionRefs(schoolId, body) {
  if (body.departmentId && !(await Department.exists({ _id: body.departmentId, schoolId }))) throw bad('departmentId', 'Department does not exist in this school');
  if (body.budgetAccountId && !(await Account.exists({ _id: body.budgetAccountId, schoolId, type: 'expense' }))) throw bad('budgetAccountId', 'Must be an expenditure account of this school');
  const itemIds = [...new Set((body.items ?? []).filter((i) => i.itemId).map((i) => String(i.itemId)))];
  if (itemIds.length && await InventoryItem.countDocuments({ schoolId, _id: { $in: itemIds } }) !== itemIds.length) throw bad('items', 'An inventory item does not exist in this school');
  if (body.requiredBy && body.requiredBy < (await schoolToday(await getSchoolTimezone(schoolId)))) throw bad('requiredBy', 'The required-by date cannot be in the past');
}
const seesAllReqs = (codes) => ['procurement.requisitions.read', 'procurement.approvals.level1', 'procurement.approvals.level2', 'procurement.approvals.level3', 'procurement.orders.create'].some((c) => codes.has(c));

export async function createRequisition(schoolId, actorId, body, ctx) {
  await checkRequisitionRefs(schoolId, body);
  const { submit, items: rawItems, ...rest } = body; const { items, totalMinor } = R.requisitionTotals(rawItems);
  const settings = await loadSettings(schoolId);
  const r = await Requisition.create({ ...rest, schoolId, number: `PR-${pad(await nextSequence(schoolId, 'requisition'))}`, items, totalMinor: Math.max(totalMinor, 1), requiredLevel: R.requiredLevel(settings.approvalTiers, totalMinor), createdBy: actorId, status: submit ? 'submitted' : 'draft', history: [stamp(submit ? 'submitted' : 'draft', actorId)] });
  await recordAudit(ctx, { schoolId, actorId, action: 'procurement.requisition.create', resourceType: 'requisition', resourceId: r._id, changes: { number: r.number, totalMinor, submitted: Boolean(submit) } });
  return { data: { requisition: r.toObject() } };
}
async function loadMyRequisition(schoolId, actorId, id) {
  const r = await Requisition.findOne({ _id: id, schoolId }).lean();
  if (!r) throw AppError.notFound('Requisition not found.');
  if (String(r.createdBy) !== String(actorId)) throw AppError.forbidden('Only the person who raised the request can change it.', 'NOT_REQUISITION_OWNER');
  return r;
}
export async function updateRequisition(schoolId, actorId, id, body, ctx) {
  const r = await loadMyRequisition(schoolId, actorId, id);
  if (!R.REQ_EDITABLE.includes(r.status)) throw AppError.conflict(`A ${r.status} request cannot be edited.`, 'INVALID_STATE_TRANSITION');
  await checkRequisitionRefs(schoolId, body);
  const set = { ...body }; delete set.items;
  if (body.items) { const t = R.requisitionTotals(body.items); set.items = t.items; set.totalMinor = Math.max(t.totalMinor, 1); set.requiredLevel = R.requiredLevel((await loadSettings(schoolId)).approvalTiers, t.totalMinor); }
  const upd = await Requisition.findOneAndUpdate({ _id: id, schoolId, createdBy: actorId, status: { $in: R.REQ_EDITABLE } }, { $set: set }, { new: true });
  if (!upd) throw AppError.conflict('The request changed while you were editing it.', 'VERSION_CONFLICT');
  await recordAudit(ctx, { schoolId, actorId, action: 'procurement.requisition.update', resourceType: 'requisition', resourceId: id, changes: { fields: Object.keys(body) } });
  return { data: { requisition: upd.toObject() } };
}
async function moveReq(schoolId, id, to, set, actorId, ctx, action, { note, filter } = {}) {
  const from = Object.entries(R.REQ_TRANSITIONS).filter(([, t]) => t.includes(to)).map(([f]) => f);
  const upd = await Requisition.findOneAndUpdate({ _id: id, schoolId, status: { $in: from }, ...filter }, { $set: { status: to, ...set }, $push: { history: stamp(to, actorId, note) } }, { new: true });
  if (!upd) { const e = await Requisition.findOne({ _id: id, schoolId }).select('status').lean(); if (!e) throw AppError.notFound('Requisition not found.'); throw AppError.conflict(`A ${e.status} request cannot become ${to}.`, 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action, resourceType: 'requisition', resourceId: id, reason: note, changes: { to, totalMinor: upd.totalMinor } });
  return upd;
}
export async function submitRequisition(schoolId, actorId, id, ctx) {
  const r = await loadMyRequisition(schoolId, actorId, id);
  await checkRequisitionRefs(schoolId, { requiredBy: r.requiredBy, items: r.items });
  const level = R.requiredLevel((await loadSettings(schoolId)).approvalTiers, r.totalMinor);
  return { data: { requisition: (await moveReq(schoolId, id, 'submitted', { requiredLevel: level }, actorId, ctx, 'procurement.requisition.submit', { filter: { createdBy: actorId } })).toObject() } };
}
export async function cancelRequisition(schoolId, actorId, codes, id, ctx) {
  const r = await Requisition.findOne({ _id: id, schoolId }).lean();
  if (!r) throw AppError.notFound('Requisition not found.');
  if (String(r.createdBy) !== String(actorId) && !codes.has('procurement.orders.cancel')) throw AppError.forbidden('Only the person who raised the request can cancel it.', 'NOT_REQUISITION_OWNER');
  return { data: { requisition: (await moveReq(schoolId, id, 'cancelled', {}, actorId, ctx, 'procurement.requisition.cancel')).toObject() } };
}
/** approve, return and reject all need an approval level that covers the amount, and never by the person who raised it. */
async function decide(schoolId, actorId, codes, id, to, comment, ctx) {
  const r = await Requisition.findOne({ _id: id, schoolId }).select('createdBy requiredLevel totalMinor status').lean();
  if (!r) throw AppError.notFound('Requisition not found.');
  const held = R.heldLevel(codes); const blocked = R.approvalBlock({ held, required: r.requiredLevel ?? 1, makerId: r.createdBy, actorId });
  if (blocked) throw AppError.forbidden(blocked, String(r.createdBy) === String(actorId) ? 'SEPARATION_OF_DUTIES' : 'APPROVAL_LEVEL_TOO_LOW');
  return moveReq(schoolId, id, to, { decision: { by: actorId, at: new Date(), level: held, comment } }, actorId, ctx, `procurement.requisition.${to}`, { note: comment, filter: { status: 'submitted' } });
}
export const approveRequisition = async (schoolId, actorId, codes, id, { comment }, ctx) => ({ data: { requisition: (await decide(schoolId, actorId, codes, id, 'approved', comment, ctx)).toObject() } });
export const returnRequisition = async (schoolId, actorId, codes, id, { comment }, ctx) => ({ data: { requisition: (await decide(schoolId, actorId, codes, id, 'returned', comment, ctx)).toObject() } });
export const rejectRequisition = async (schoolId, actorId, codes, id, { comment }, ctx) => ({ data: { requisition: (await decide(schoolId, actorId, codes, id, 'rejected', comment, ctx)).toObject() } });

export async function listRequisitions(schoolId, actorId, codes, q) {
  const all = seesAllReqs(codes); const held = R.heldLevel(codes);
  const extra = { ...((!all || q.mine) && { createdBy: actorId }), ...(q.departmentId && { departmentId: q.departmentId }), ...(q.awaiting === 'me' && { status: 'submitted', requiredLevel: { $lte: held }, createdBy: { $ne: actorId } }) };
  const { items, meta } = await listScoped(Requisition, schoolId, q, { filterFields: q.awaiting ? [] : ['status'], searchFields: ['number', 'purpose'], sortFields: ['createdAt', 'requiredBy', 'totalMinor'], defaultSort: '-createdAt', extra, select: '-items' });
  return { data: { requisitions: items }, meta };
}
export async function getRequisition(schoolId, actorId, codes, id) {
  const r = await Requisition.findOne({ _id: id, schoolId }).lean();
  if (!r || (!seesAllReqs(codes) && String(r.createdBy) !== String(actorId))) throw AppError.notFound('Requisition not found.');
  return { data: { requisition: r } };
}

// ====================================================================== purchase orders
const publicPO = (po) => po;
export async function createOrder(schoolId, actorId, body, ctx) {
  const [requisition, vendor, settings] = await Promise.all([Requisition.findOne({ _id: body.requisitionId, schoolId }).lean(), Vendor.findOne({ _id: body.vendorId, schoolId }).lean(), loadSettings(schoolId)]);
  if (!requisition) throw bad('requisitionId', 'Requisition does not exist in this school');
  if (!vendor) throw bad('vendorId', 'Vendor does not exist in this school');
  if (vendor.status !== 'active') throw AppError.conflict(`This vendor is ${vendor.status} and cannot receive new orders.`, 'VENDOR_NOT_ACTIVE');
  if (requisition.status !== 'approved') throw AppError.conflict(`Only an approved request can be ordered (this one is ${requisition.status}).`, 'REQUISITION_NOT_APPROVED');
  const itemIds = [...new Set(body.lines.filter((l) => l.itemId).map((l) => String(l.itemId)))];
  if (itemIds.length && await InventoryItem.countDocuments({ schoolId, _id: { $in: itemIds } }) !== itemIds.length) throw bad('lines', 'An inventory item does not exist in this school');
  const priced = R.priceLines(body.lines.map(({ lineNo, ...l }) => l)); // line numbers are assigned by the server
  if (!R.withinApproved(priced.totalMinor, requisition.totalMinor, settings.poToleranceBp)) throw AppError.conflict(`The order total ${priced.totalMinor} is above what was approved (${requisition.totalMinor}) by more than the allowed ${settings.poToleranceBp / 100}%. Raise a new request for the difference.`, 'ABOVE_APPROVED_AMOUNT');
  const poId = new mongoose.Types.ObjectId();
  const claimed = await Requisition.findOneAndUpdate({ _id: requisition._id, schoolId, status: 'approved', purchaseOrderId: null }, { $set: { status: 'ordered', purchaseOrderId: poId }, $push: { history: stamp('ordered', actorId) } }, { new: true });
  if (!claimed) throw AppError.conflict('This request was just ordered by someone else.', 'REQUISITION_ALREADY_ORDERED');
  let po;
  try {
    po = await PurchaseOrder.create({ _id: poId, schoolId, number: `PO-${pad(await nextSequence(schoolId, 'purchase_order'))}`, requisitionId: requisition._id, vendorId: vendor._id, status: 'draft', expectedDate: body.expectedDate, terms: body.terms, deliveryLocation: body.deliveryLocation,
      lines: priced.lines.map((l) => ({ ...l, receivedQty: 0, acceptedQty: 0, rejectedQty: 0, billedQty: 0, billableQty: 0, remainingQty: l.quantity })), subtotalMinor: priced.subtotalMinor, taxMinor: priced.taxMinor, totalMinor: priced.totalMinor, createdBy: actorId, history: [stamp('draft', actorId)] });
  } catch (err) { await Requisition.updateOne({ _id: requisition._id, schoolId, purchaseOrderId: poId }, { $set: { status: 'approved', purchaseOrderId: null } }); throw err; }
  await recordAudit(ctx, { schoolId, actorId, action: 'procurement.order.create', resourceType: 'purchase_order', resourceId: po._id, changes: { number: po.number, totalMinor: po.totalMinor, requisition: requisition.number } });
  return { data: { order: publicPO(po.toObject()) } };
}
async function movePO(schoolId, id, to, set, actorId, ctx, action, { note, filter } = {}) {
  const from = Object.entries(R.PO_TRANSITIONS).filter(([, t]) => t.includes(to)).map(([f]) => f);
  const upd = await PurchaseOrder.findOneAndUpdate({ _id: id, schoolId, status: { $in: from }, ...filter }, { $set: { status: to, ...set }, $push: { history: stamp(to, actorId, note) } }, { new: true });
  if (!upd) { const e = await PurchaseOrder.findOne({ _id: id, schoolId }).select('status').lean(); if (!e) throw AppError.notFound('Purchase order not found.'); throw AppError.conflict(`A ${e.status} order cannot become ${to}.`, 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action, resourceType: 'purchase_order', resourceId: id, reason: note, changes: { to, number: upd.number } });
  return upd;
}
/** Issuing records that the order was sent. An email goes to the addresses given when a mail provider is configured; the order is issued either way. */
export async function issueOrder(schoolId, actorId, id, { sentTo = [] }, ctx) {
  const po = await getOr404(PurchaseOrder, schoolId, id, 'Purchase order'); const vendor = await Vendor.findOne({ _id: po.vendorId, schoolId }).lean();
  if (!vendor || vendor.status !== 'active') throw AppError.conflict('The vendor is no longer active.', 'VENDOR_NOT_ACTIVE');
  const upd = await movePO(schoolId, id, 'issued', { issuedAt: new Date(), issuedBy: actorId, sentTo }, actorId, ctx, 'procurement.order.issue', { filter: { status: 'draft' } });
  const emailed = [];
  for (const to of sentTo) { try { await sendEmail({ to, subject: `Purchase order ${upd.number}`, body: `Purchase order ${upd.number}\nTotal: INR ${(upd.totalMinor / 100).toFixed(2)}\n${upd.lines.map((l) => `${l.lineNo}. ${l.description} x ${l.quantity} ${l.unit} @ INR ${(l.unitPriceMinor / 100).toFixed(2)}`).join('\n')}${upd.expectedDate ? `\nExpected by ${upd.expectedDate.toISOString().slice(0, 10)}` : ''}` }); emailed.push(to); } catch { /* the order stays issued; the person can resend */ } }
  return { data: { order: publicPO(upd.toObject()), emailed } };
}
export async function cancelOrder(schoolId, actorId, id, { reason }, ctx) {
  const po = await getOr404(PurchaseOrder, schoolId, id, 'Purchase order');
  if (po.lines.some((l) => l.receivedQty > 0)) throw AppError.conflict('Goods were already received on this order. Close it instead of cancelling.', 'ORDER_PARTLY_RECEIVED');
  const upd = await movePO(schoolId, id, 'cancelled', { cancelReason: reason }, actorId, ctx, 'procurement.order.cancel', { note: reason, filter: { status: { $in: ['draft', 'issued'] } } });
  await Requisition.updateOne({ _id: po.requisitionId, schoolId, purchaseOrderId: po._id, status: 'ordered' }, { $set: { status: 'approved', purchaseOrderId: null }, $push: { history: stamp('approved', actorId, `order ${po.number} cancelled`) } });
  return { data: { order: publicPO(upd.toObject()) } };
}
export async function closeOrder(schoolId, actorId, id, ctx) {
  return { data: { order: publicPO((await movePO(schoolId, id, 'closed', {}, actorId, ctx, 'procurement.order.close', { filter: { status: { $in: ['partially_received', 'received'] } } })).toObject()) } };
}
export async function listOrders(schoolId, q) {
  const { items, meta } = await listScoped(PurchaseOrder, schoolId, q, { filterFields: ['status', 'vendorId', 'requisitionId'], searchFields: ['number'], sortFields: ['createdAt', 'totalMinor', 'expectedDate'], defaultSort: '-createdAt', select: '-lines -history' });
  return { data: { orders: items }, meta };
}
export async function getOrder(schoolId, id) {
  const po = await PurchaseOrder.findOne({ _id: id, schoolId }).lean(); if (!po) throw AppError.notFound('Purchase order not found.');
  const [vendor, requisition, receipts, invoices] = await Promise.all([Vendor.findOne({ _id: po.vendorId, schoolId }).select('code name status').lean(), Requisition.findOne({ _id: po.requisitionId, schoolId }).select('number purpose totalMinor').lean(),
    GoodsReceipt.find({ schoolId, purchaseOrderId: id }).select('number receivedDate deliveryNoteNo').sort({ receivedDate: -1 }).lean(), VendorInvoice.find({ schoolId, purchaseOrderId: id }).select('number vendorInvoiceNumber totalMinor status').lean()]);
  return { data: { order: po, vendor, requisition, receipts, invoices } };
}

// ====================================================================== goods receipt
/**
 * Records a delivery. Each purchase-order line is updated by a guarded atomic step that refuses to receive more than remains,
 * so two people receiving at once cannot over-receive. If a later line or the receipt itself fails, earlier lines are put back.
 * Stock and asset records are then created (idempotently); a failure there is reported on the receipt and can be retried.
 */
export async function createReceipt(schoolId, actorId, body, ctx) {
  const po = await PurchaseOrder.findOne({ _id: body.purchaseOrderId, schoolId }).lean();
  if (!po) throw bad('purchaseOrderId', 'Purchase order does not exist in this school');
  if (!['issued', 'partially_received'].includes(po.status)) throw AppError.conflict(`Goods cannot be received on a ${po.status} order.`, 'INVALID_STATE_TRANSITION');
  const problems = R.grnProblems(po.lines, body.lines); if (problems.length) throw AppError.validation(problems.map((p) => ({ location: 'body', ...p })));
  const applied = [];
  const undo = async () => { for (const l of applied.reverse()) await PurchaseOrder.updateOne({ _id: po._id, schoolId, 'lines.lineNo': l.poLineNo }, { $inc: { 'lines.$.receivedQty': -l.receivedQty, 'lines.$.acceptedQty': -l.acceptedQty, 'lines.$.rejectedQty': -l.rejectedQty, 'lines.$.remainingQty': l.receivedQty, 'lines.$.billableQty': -l.acceptedQty } }); };
  try {
    for (const l of body.lines) {
      const res = await PurchaseOrder.updateOne({ _id: po._id, schoolId, status: { $in: ['issued', 'partially_received'] }, lines: { $elemMatch: { lineNo: l.poLineNo, remainingQty: { $gte: l.receivedQty } } } },
        { $inc: { 'lines.$.receivedQty': l.receivedQty, 'lines.$.acceptedQty': l.acceptedQty, 'lines.$.rejectedQty': l.rejectedQty, 'lines.$.remainingQty': -l.receivedQty, 'lines.$.billableQty': l.acceptedQty } });
      if (!res.modifiedCount) throw AppError.conflict(`Line ${l.poLineNo} cannot take that quantity any more. Reload the order.`, 'OVER_RECEIPT');
      applied.push(l);
    }
  } catch (err) { await undo(); throw err; }
  let grn;
  try {
    grn = await GoodsReceipt.create({ schoolId, number: `GRN-${pad(await nextSequence(schoolId, 'goods_receipt'))}`, purchaseOrderId: po._id, vendorId: po.vendorId, receivedDate: body.receivedDate, deliveryNoteNo: body.deliveryNoteNo, notes: body.notes, receivedBy: actorId,
      lines: body.lines.map((l) => ({ ...l, quality: R.receiptQuality(l) })) });
  } catch (err) { await undo(); throw err; }
  const fresh = await PurchaseOrder.findOne({ _id: po._id, schoolId }).lean();
  await PurchaseOrder.updateOne({ _id: po._id, schoolId, status: { $in: ['issued', 'partially_received'] } }, { $set: { status: R.poStatusAfterReceipt(fresh.lines) }, $push: { history: stamp(R.poStatusAfterReceipt(fresh.lines), actorId, grn.number) } });
  await recordAudit(ctx, { schoolId, actorId, action: 'procurement.receipt.create', resourceType: 'goods_receipt', resourceId: grn._id, changes: { number: grn.number, order: po.number, lines: grn.lines.length, rejected: grn.lines.reduce((s, l) => s + l.rejectedQty, 0) } });
  const effects = await applyReceiptEffects(schoolId, actorId, grn._id, ctx);
  return { data: { receipt: effects.receipt, effects: effects.summary } };
}
const MAX_ASSETS_PER_LINE = 200;
/** Idempotent: inventory uses an event key per receipt line; assets are skipped when their code already exists. */
export async function applyReceiptEffects(schoolId, actorId, grnId, ctx) {
  const grn = await GoodsReceipt.findOne({ _id: grnId, schoolId }); const po = await PurchaseOrder.findOne({ _id: grn.purchaseOrderId, schoolId }).lean();
  const errors = []; const summary = { stockLines: 0, assets: 0 };
  for (const gl of grn.lines) {
    const pl = po.lines.find((l) => l.lineNo === gl.poLineNo); if (!pl || gl.acceptedQty < 1) continue;
    try {
      if (pl.itemId) { const { data } = await postTransaction(schoolId, actorId, { itemId: pl.itemId, transactionType: 'receive', quantity: gl.acceptedQty, unitCostMinor: pl.unitPriceMinor, referenceType: 'goods_receipt', referenceId: grn._id, eventKey: `grn:${grn._id}:${gl.poLineNo}`, reason: `Received on ${grn.number}` }, ctx); gl.inventoryTransactionId = data.transaction._id; summary.stockLines += 1; }
      if (pl.asset) {
        if (gl.acceptedQty > MAX_ASSETS_PER_LINE) throw new Error(`Too many assets on one line (max ${MAX_ASSETS_PER_LINE}); receive in smaller lots`);
        const ids = [];
        for (let i = 1; i <= gl.acceptedQty; i += 1) {
          const assetCode = `AS-${grn.number}-${gl.poLineNo}-${i}`.toUpperCase();
          const existing = await Asset.findOne({ schoolId, assetCode }).select('_id').lean();
          if (existing) { ids.push(existing._id); continue; }
          const warranty = pl.asset.warrantyMonths ? new Date(Date.UTC(grn.receivedDate.getUTCFullYear(), grn.receivedDate.getUTCMonth() + pl.asset.warrantyMonths, grn.receivedDate.getUTCDate())) : undefined;
          const a = await Asset.create({ schoolId, assetCode, name: pl.description.slice(0, 100), category: pl.asset.category, purchaseDate: grn.receivedDate, purchaseCostMinor: Math.round(pl.totalMinor / pl.quantity), warrantyExpiry: warranty, usefulLifeMonths: pl.asset.usefulLifeMonths, salvageMinor: pl.asset.salvageMinor ?? 0, vendorId: po.vendorId, purchaseOrderId: po._id, createdBy: actorId, history: [{ type: 'created', by: actorId, at: new Date(), note: `From ${grn.number}` }] });
          ids.push(a._id); summary.assets += 1;
        }
        gl.assetIds = ids;
      }
    } catch (err) { errors.push(`Line ${gl.poLineNo}: ${err.message}`); }
  }
  grn.effects = { applied: errors.length === 0, errors }; await grn.save();
  return { receipt: grn.toObject(), summary: { ...summary, applied: errors.length === 0, errors } };
}
export async function retryReceiptEffects(schoolId, actorId, id, ctx) { await getOr404(GoodsReceipt, schoolId, id, 'Goods receipt'); const r = await applyReceiptEffects(schoolId, actorId, id, ctx); return { data: { receipt: r.receipt, effects: r.summary } }; }
export async function listReceipts(schoolId, q) { const { items, meta } = await listScoped(GoodsReceipt, schoolId, q, { filterFields: ['purchaseOrderId', 'vendorId'], searchFields: ['number', 'deliveryNoteNo'], sortFields: ['receivedDate', 'createdAt'], defaultSort: '-receivedDate' }); return { data: { receipts: items }, meta }; }
export async function getReceipt(schoolId, id) { return { data: { receipt: (await getOr404(GoodsReceipt, schoolId, id, 'Goods receipt')).toObject() } }; }

// ====================================================================== vendor invoices and the three-way match
async function matchAgainst(schoolId, po, draft) {
  const s = await loadSettings(schoolId);
  return R.threeWayMatch(po.lines.map((l) => ({ ...l, acceptedQty: l.acceptedQty, billedQty: l.billedQty })), draft, s);
}
export async function createInvoice(schoolId, actorId, body, ctx) {
  const po = await PurchaseOrder.findOne({ _id: body.purchaseOrderId, schoolId }).lean();
  if (!po) throw bad('purchaseOrderId', 'Purchase order does not exist in this school');
  if (['draft', 'cancelled'].includes(po.status)) throw AppError.conflict(`An invoice cannot be matched to a ${po.status} order.`, 'INVALID_STATE_TRANSITION');
  if (await VendorInvoice.exists({ schoolId, vendorId: po.vendorId, vendorInvoiceNumber: body.vendorInvoiceNumber })) throw AppError.conflict('This vendor invoice number was already entered for this vendor.', 'DUPLICATE_VENDOR_INVOICE');
  const vendor = await Vendor.findOne({ _id: po.vendorId, schoolId }).select('paymentTermsDays').lean();
  const m = await matchAgainst(schoolId, po, body); const priced = R.priceLines(body.lines.map((l) => ({ ...l, lineNo: l.poLineNo })));
  const dueDate = body.dueDate ?? new Date(body.invoiceDate.getTime() + (vendor?.paymentTermsDays ?? 30) * 86400000);
  const status = m.result === 'matched' ? 'matched' : 'on_hold';
  const inv = await VendorInvoice.create({ schoolId, number: `VB-${pad(await nextSequence(schoolId, 'vendor_invoice'))}`, vendorId: po.vendorId, purchaseOrderId: po._id, vendorInvoiceNumber: body.vendorInvoiceNumber, invoiceDate: body.invoiceDate, dueDate,
    lines: priced.lines.map((l) => ({ poLineNo: l.poLineNo, quantity: l.quantity, unitPriceMinor: l.unitPriceMinor, taxBp: l.taxBp, amountMinor: l.amountMinor, taxMinor: l.taxMinor })), subtotalMinor: priced.subtotalMinor, taxMinor: priced.taxMinor, totalMinor: priced.totalMinor, declaredTotalMinor: body.declaredTotalMinor,
    status, match: { result: m.result, overridable: m.overridable, issues: m.issues, matchedAt: new Date() }, createdBy: actorId, history: [stamp(status, actorId, m.result === 'matched' ? 'three-way match passed' : `${m.issues.length} matching issue(s)`)] });
  await recordAudit(ctx, { schoolId, actorId, action: 'procurement.invoice.create', resourceType: 'vendor_invoice', resourceId: inv._id, changes: { number: inv.number, totalMinor: inv.totalMinor, match: m.result } });
  return { data: { invoice: inv.toObject() } };
}
export async function rematchInvoice(schoolId, actorId, id, ctx) {
  const inv = await getOr404(VendorInvoice, schoolId, id, 'Invoice');
  if (inv.status !== 'on_hold') throw AppError.conflict(`A ${inv.status} invoice is not on hold.`, 'INVALID_STATE_TRANSITION');
  const po = await PurchaseOrder.findOne({ _id: inv.purchaseOrderId, schoolId }).lean();
  const m = await matchAgainst(schoolId, po, { lines: inv.lines.map((l) => ({ poLineNo: l.poLineNo, quantity: l.quantity, unitPriceMinor: l.unitPriceMinor, taxBp: l.taxBp })), declaredTotalMinor: inv.declaredTotalMinor });
  const status = m.result === 'matched' ? 'matched' : 'on_hold';
  const upd = await VendorInvoice.findOneAndUpdate({ _id: id, schoolId, status: 'on_hold' }, { $set: { status, match: { result: m.result, overridable: m.overridable, issues: m.issues, matchedAt: new Date() } }, $push: { history: stamp(status, actorId, 're-matched') } }, { new: true });
  if (!upd) throw AppError.conflict('The invoice changed. Reload it.', 'INVALID_STATE_TRANSITION');
  await recordAudit(ctx, { schoolId, actorId, action: 'procurement.invoice.rematch', resourceType: 'vendor_invoice', resourceId: id, changes: { result: m.result } });
  return { data: { invoice: upd.toObject() } };
}
export async function rejectInvoice(schoolId, actorId, id, { reason }, ctx) {
  const upd = await VendorInvoice.findOneAndUpdate({ _id: id, schoolId, status: { $in: ['matched', 'on_hold'] } }, { $set: { status: 'rejected', rejectionReason: reason }, $push: { history: stamp('rejected', actorId, reason) } }, { new: true });
  if (!upd) { const e = await VendorInvoice.findOne({ _id: id, schoolId }).select('status').lean(); if (!e) throw AppError.notFound('Invoice not found.'); throw AppError.conflict(`A ${e.status} invoice cannot be rejected.`, 'INVALID_STATE_TRANSITION'); }
  await recordAudit(ctx, { schoolId, actorId, action: 'procurement.invoice.reject', resourceType: 'vendor_invoice', resourceId: id, reason });
  return { data: { invoice: upd.toObject() } };
}

async function accountingTodo(schoolId, actorId, kind, inv, vendor, settings, ctx) {
  const a = settings.accounting;
  if (!a?.payableAccountId || !a?.defaultExpenseAccountId) return { warning: 'Accounting accounts are not set up for procurement, so no ledger entry was drafted.' };
  try {
    if (kind === 'bill') {
      const taxSeparate = Boolean(a.inputTaxAccountId && inv.taxMinor);
      const lines = [{ accountId: a.defaultExpenseAccountId, debitMinor: inv.subtotalMinor + (taxSeparate ? 0 : inv.taxMinor) }, ...(taxSeparate ? [{ accountId: a.inputTaxAccountId, debitMinor: inv.taxMinor }] : []), { accountId: a.payableAccountId, creditMinor: inv.totalMinor, partyType: 'vendor', partyId: vendor._id }];
      const { data } = await createVoucher(schoolId, actorId, { type: 'bill', date: inv.invoiceDate, narration: `Vendor bill ${inv.vendorInvoiceNumber} from ${vendor.name} (${inv.number})`, reference: inv.vendorInvoiceNumber, lines }, ctx, { source: { type: 'vendor_invoice', id: inv._id } });
      return { voucherId: data.voucher._id };
    }
    if (!a.bankAccountId) return { warning: 'No bank account is set up for procurement payments, so no payment entry was drafted.' };
    const date = schoolToday(await getSchoolTimezone(schoolId));
    const { data } = await createVoucher(schoolId, actorId, { type: 'payment', date, narration: `Payment of ${inv.number} to ${vendor.name}`, reference: inv.paid?.reference, lines: [{ accountId: a.payableAccountId, debitMinor: inv.totalMinor, partyType: 'vendor', partyId: vendor._id }, { accountId: a.bankAccountId, creditMinor: inv.totalMinor }] }, ctx, { source: { type: 'vendor_payment', id: inv._id } });
    return { voucherId: data.voucher._id };
  } catch (err) { return { warning: `The ledger entry could not be drafted: ${err.message}` }; }
}

/** Approval for payment. Reserves the billed quantities against what was received, so the same goods can never be paid twice. */
export async function approveInvoice(schoolId, actorId, codes, id, { overrideReason }, ctx) {
  const inv = await VendorInvoice.findOne({ _id: id, schoolId }).lean();
  if (!inv) throw AppError.notFound('Invoice not found.');
  if (String(inv.createdBy) === String(actorId)) throw AppError.forbidden('You cannot approve an invoice you entered.', 'SEPARATION_OF_DUTIES');
  const overriding = inv.status === 'on_hold';
  if (!['matched', 'on_hold'].includes(inv.status)) throw AppError.conflict(`A ${inv.status} invoice cannot be approved.`, 'INVALID_STATE_TRANSITION');
  if (!overriding && !codes.has('procurement.invoices.approve')) throw AppError.forbidden('You are not allowed to approve invoices.', 'FORBIDDEN');
  if (overriding) {
    if (!inv.match?.overridable) throw AppError.conflict('This invoice bills goods that were not received and accepted. Record the delivery, then re-match it.', 'QUANTITY_MISMATCH');
    if (!codes.has('procurement.invoices.override_match')) throw AppError.forbidden('A mismatched invoice needs someone allowed to override the match.', 'OVERRIDE_NOT_ALLOWED');
    if (!overrideReason) throw bad('overrideReason', 'Give the reason for approving despite the mismatch');
  }
  const reserved = [];
  try {
    for (const l of inv.lines) {
      const res = await PurchaseOrder.updateOne({ _id: inv.purchaseOrderId, schoolId, lines: { $elemMatch: { lineNo: l.poLineNo, billableQty: { $gte: l.quantity } } } }, { $inc: { 'lines.$.billableQty': -l.quantity, 'lines.$.billedQty': l.quantity } });
      if (!res.modifiedCount) throw AppError.conflict(`Line ${l.poLineNo} has already been billed on another approved invoice.`, 'ALREADY_BILLED');
      reserved.push(l);
    }
    const upd = await VendorInvoice.findOneAndUpdate({ _id: id, schoolId, status: inv.status }, { $set: { status: 'approved', approvedBy: actorId, approvedAt: new Date(), ...(overriding && { override: { by: actorId, reason: overrideReason, at: new Date() } }) }, $push: { history: stamp('approved', actorId, overrideReason) } }, { new: true });
    if (!upd) throw AppError.conflict('The invoice changed. Reload it.', 'INVALID_STATE_TRANSITION');
    const [vendor, settings] = await Promise.all([Vendor.findOne({ _id: inv.vendorId, schoolId }).select('name').lean(), loadSettings(schoolId)]);
    const acc = await accountingTodo(schoolId, actorId, 'bill', upd, vendor, settings, ctx);
    const final = await VendorInvoice.findOneAndUpdate({ _id: id, schoolId }, { $set: { accounting: { billVoucherId: acc.voucherId, warning: acc.warning } } }, { new: true });
    await recordAudit(ctx, { schoolId, actorId, action: 'procurement.invoice.approve', resourceType: 'vendor_invoice', resourceId: id, reason: overrideReason, changes: { totalMinor: upd.totalMinor, overridden: overriding } });
    return { data: { invoice: final.toObject(), accountingWarning: acc.warning ?? null } };
  } catch (err) {
    for (const l of reserved) await PurchaseOrder.updateOne({ _id: inv.purchaseOrderId, schoolId, 'lines.lineNo': l.poLineNo }, { $inc: { 'lines.$.billableQty': l.quantity, 'lines.$.billedQty': -l.quantity } });
    throw err;
  }
}
export async function payInvoice(schoolId, actorId, id, { reference, mode }, ctx) {
  const inv = await VendorInvoice.findOne({ _id: id, schoolId }).lean();
  if (!inv) throw AppError.notFound('Invoice not found.');
  if (String(inv.createdBy) === String(actorId)) throw AppError.forbidden('You cannot pay an invoice you entered.', 'SEPARATION_OF_DUTIES');
  const upd = await VendorInvoice.findOneAndUpdate({ _id: id, schoolId, status: 'approved' }, { $set: { status: 'paid', paid: { by: actorId, at: new Date(), reference, mode } }, $push: { history: stamp('paid', actorId, reference) } }, { new: true });
  if (!upd) throw AppError.conflict(`A ${inv.status} invoice cannot be paid.`, 'INVALID_STATE_TRANSITION');
  const [vendor, settings] = await Promise.all([Vendor.findOne({ _id: inv.vendorId, schoolId }).select('name').lean(), loadSettings(schoolId)]);
  const acc = await accountingTodo(schoolId, actorId, 'payment', upd, vendor, settings, ctx);
  const final = await VendorInvoice.findOneAndUpdate({ _id: id, schoolId }, { $set: { 'accounting.paymentVoucherId': acc.voucherId, ...(acc.warning && { 'accounting.warning': acc.warning }) } }, { new: true });
  await recordAudit(ctx, { schoolId, actorId, action: 'procurement.invoice.pay', resourceType: 'vendor_invoice', resourceId: id, changes: { totalMinor: upd.totalMinor, mode } });
  return { data: { invoice: final.toObject(), accountingWarning: acc.warning ?? null } };
}
export async function listInvoices(schoolId, q, today) {
  const extra = { ...(q.overdue && { status: 'approved', dueDate: { $lt: today } }) };
  const { items, meta } = await listScoped(VendorInvoice, schoolId, q, { filterFields: q.overdue ? ['vendorId', 'purchaseOrderId'] : ['status', 'vendorId', 'purchaseOrderId'], searchFields: ['number', 'vendorInvoiceNumber'], sortFields: ['createdAt', 'invoiceDate', 'dueDate', 'totalMinor'], defaultSort: '-createdAt', extra, select: '-lines -history' });
  return { data: { invoices: items }, meta };
}
export async function getInvoice(schoolId, id) { return { data: { invoice: (await getOr404(VendorInvoice, schoolId, id, 'Invoice')).toObject() } }; }
export async function addInvoiceDocument(schoolId, actorId, id, file, category, ctx) { await getOr404(VendorInvoice, schoolId, id, 'Invoice'); return storeDocument({ schoolId, actorId, ownerType: 'vendor_invoice', ownerId: id, category, file }, ctx); }
export async function listInvoiceDocuments(schoolId, id) { await getOr404(VendorInvoice, schoolId, id, 'Invoice'); return { data: { documents: (await Document.find({ schoolId, ownerType: 'vendor_invoice', ownerId: id }).sort({ createdAt: -1 }).lean()).map(publicDoc) } }; }

// ====================================================================== dashboard and asset depreciation
export async function summary(schoolId) {
  const today = schoolToday(await getSchoolTimezone(schoolId));
  const [reqs, orders, invoices, overdue] = await Promise.all([
    Requisition.aggregate([{ $match: { schoolId: oid(schoolId), status: { $in: ['submitted', 'approved'] } } }, { $group: { _id: '$status', n: { $sum: 1 }, totalMinor: { $sum: '$totalMinor' } } }]),
    PurchaseOrder.aggregate([{ $match: { schoolId: oid(schoolId), status: { $in: ['draft', 'issued', 'partially_received'] } } }, { $group: { _id: '$status', n: { $sum: 1 }, totalMinor: { $sum: '$totalMinor' } } }]),
    VendorInvoice.aggregate([{ $match: { schoolId: oid(schoolId), status: { $in: ['matched', 'on_hold', 'approved'] } } }, { $group: { _id: '$status', n: { $sum: 1 }, totalMinor: { $sum: '$totalMinor' } } }]),
    VendorInvoice.countDocuments({ schoolId, status: 'approved', dueDate: { $lt: today } }),
  ]);
  const by = (rows) => Object.fromEntries(rows.map((r) => [r._id, { count: r.n, totalMinor: r.totalMinor }]));
  return { data: { requisitions: by(reqs), orders: by(orders), invoices: by(invoices), overdueInvoices: overdue, generatedAt: new Date() } };
}
export async function assetDepreciation(schoolId, q) {
  const asOf = q.asOf ?? schoolToday(await getSchoolTimezone(schoolId));
  const { items, meta } = await listScoped(Asset, schoolId, q, { searchFields: ['name', 'assetCode'], sortFields: ['purchaseDate', 'assetCode'], defaultSort: 'assetCode', extra: { status: { $ne: 'disposed' }, purchaseCostMinor: { $gt: 0 }, usefulLifeMonths: { $gt: 0 }, purchaseDate: { $lte: asOf } } });
  const rows = items.map((a) => ({ assetId: a._id, assetCode: a.assetCode, name: a.name, category: a.category, purchaseDate: a.purchaseDate, costMinor: a.purchaseCostMinor, salvageMinor: a.salvageMinor ?? 0, usefulLifeMonths: a.usefulLifeMonths, ...R.straightLine({ costMinor: a.purchaseCostMinor, salvageMinor: a.salvageMinor ?? 0, usefulLifeMonths: a.usefulLifeMonths, purchaseDate: a.purchaseDate, asOf }) }));
  return { data: { asOf, method: 'straight_line_monthly', assets: rows, pageTotals: { costMinor: rows.reduce((s, r) => s + r.costMinor, 0), accumulatedMinor: rows.reduce((s, r) => s + r.accumulatedMinor, 0), bookValueMinor: rows.reduce((s, r) => s + r.bookValueMinor, 0) }, note: 'Only assets that have a cost, purchase date and useful life are listed. Cost includes tax when created from a goods receipt.' }, meta };
}
export { codesOf };
