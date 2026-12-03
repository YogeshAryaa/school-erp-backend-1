import { AppError } from '../../shared/errors/AppError.js';
import { flattenForSet } from '../../shared/database/scoped.js';
import { recordAudit } from '../audit/service.js';
import { School } from './model.js';
import { SchoolSettings } from './settings.model.js';

const PROFILE_FIELDS = ['_id', 'name', 'code', 'status', 'timezone', 'currency', 'defaultLanguage', 'address', 'contact', 'branding', 'multiCampusEnabled', '__v'];
const brand = (b = {}) => ({ primaryColor: b.primaryColor, hasLogo: Boolean(b.logoMediaId), logoUrl: b.logoMediaId ? '/api/v1/school/logo' : null });
const profile = (s) => ({ ...Object.fromEntries(PROFILE_FIELDS.map((f) => [f === '_id' ? 'id' : f, s[f]])), branding: brand(s.branding) });

export async function getSchool(schoolId) {
  const school = await School.findById(schoolId).lean();
  if (!school) throw AppError.notFound('School not found.');
  return { data: { school: profile(school) } };
}

export async function updateSchool(schoolId, actorId, body, ctx) {
  const school = await School.findById(schoolId);
  if (!school) throw AppError.notFound('School not found.');
  school.set(flattenForSet(body)); // validated, strict keys only; `code` is immutable
  await school.save();
  await recordAudit(ctx, { schoolId, actorId, action: 'school.update', resourceType: 'school', resourceId: schoolId, changes: { fields: Object.keys(flattenForSet(body)) } });
  return { data: { school: profile(school.toObject()) } };
}

export async function getSettings(schoolId) {
  const settings = await SchoolSettings.findOneAndUpdate({ schoolId }, { $setOnInsert: { schoolId } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
  const { _id, schoolId: _s, createdAt, updatedAt, ...rest } = settings;
  return { data: { settings: rest } };
}

export async function updateSettings(schoolId, actorId, body, ctx) {
  const set = flattenForSet(body);
  await SchoolSettings.findOneAndUpdate({ schoolId }, { $set: set, $setOnInsert: { schoolId } }, { upsert: true, setDefaultsOnInsert: true });
  await recordAudit(ctx, { schoolId, actorId, action: 'school.settings_update', resourceType: 'school_settings', resourceId: schoolId, changes: set });
  return getSettings(schoolId);
}
