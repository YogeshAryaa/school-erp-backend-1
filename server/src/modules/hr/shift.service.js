import { AppError } from '../../shared/errors/AppError.js';
import { getOr404, listScoped, changedFields } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { Shift, DutyRoster } from './model.js';
import { shiftWindow } from './rules.js';

const lengthMin = (s) => { const w = shiftWindow('2026-01-01', s, 'UTC'); return (w.end - w.start) / 60000; };
const checkLength = (s) => { if (lengthMin(s) > 16 * 60) throw AppError.validation([{ location: 'body', path: 'endTime', message: 'A shift cannot be longer than 16 hours' }]); };

export const listShifts = async (schoolId) => ({ data: { shifts: await Shift.find({ schoolId, status: 'active' }).sort({ startTime: 1 }).lean() } });
export async function createShift(schoolId, actorId, body, ctx) {
  checkLength(body);
  const s = await Shift.create({ ...body, schoolId });
  await recordAudit(ctx, { schoolId, actorId, action: 'shifts.create', resourceType: 'shift', resourceId: s._id, changes: { code: s.code } });
  return { data: { shift: s.toObject() } };
}
/** A shift used by future rosters cannot be re-timed (that would silently change people's schedules). */
export async function updateShift(schoolId, actorId, id, body, ctx) {
  const s = await getOr404(Shift, schoolId, id, 'Shift');
  if ((body.startTime || body.endTime) && await DutyRoster.exists({ schoolId, shiftId: s._id, active: true, workDate: { $gte: new Date(new Date().toISOString().slice(0, 10)) } })) throw AppError.conflict('Future rosters use this shift. Create a new shift instead of changing its times.', 'SHIFT_IN_USE');
  checkLength({ startTime: body.startTime ?? s.startTime, endTime: body.endTime ?? s.endTime });
  const before = s.toObject(); s.set(body); await s.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'shifts.update', resourceType: 'shift', resourceId: id, changes: changedFields(before, s.toObject(), ['name', 'startTime', 'endTime', 'breakMinutes']) });
  return { data: { shift: s.toObject() } };
}
export async function archiveShift(schoolId, actorId, id, ctx) {
  const s = await getOr404(Shift, schoolId, id, 'Shift');
  if (await DutyRoster.exists({ schoolId, shiftId: s._id, active: true, workDate: { $gte: new Date(new Date().toISOString().slice(0, 10)) } })) throw AppError.conflict('Future rosters use this shift.', 'SHIFT_IN_USE');
  s.status = 'archived'; await s.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'shifts.archive', resourceType: 'shift', resourceId: id });
  return { data: { shift: s.toObject() } };
}
export { listScoped };
