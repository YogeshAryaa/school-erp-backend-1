import { RoleAssignment } from '../roles/assignment.model.js';
import { NAVIGATION_MODULES } from '../../shared/permissions/catalogue.js';

const isEffective = (a, now) =>
  !a.revokedAt && (!a.effectiveFrom || a.effectiveFrom <= now) && (!a.effectiveTo || a.effectiveTo > now);

/** Pure: turns populated assignments into { roles, grants }. Deny by default: inactive/expired/revoked contribute nothing. */
export function flattenAccess(assignments, now = new Date()) {
  const roles = [];
  const grants = [];
  for (const a of assignments) {
    const role = a.roleId;
    if (!isEffective(a, now) || !role || role.status !== 'active') continue;
    const scope = a.scope?.type ? a.scope : { type: 'school' };
    roles.push({ key: role.key, name: role.name, roleId: String(role._id), assignmentId: String(a._id), scope });
    for (const code of role.permissions ?? []) grants.push({ code, scope, roleKey: role.key });
  }
  return { roles, grants };
}

export async function getUserAccess(userId, schoolId, now = new Date()) {
  const assignments = await RoleAssignment.find({ schoolId, userId, revokedAt: null })
    .populate({ path: 'roleId', match: { schoolId } })
    .lean();
  return flattenAccess(assignments, now);
}

export const hasPermission = (grants, code) => grants.some((g) => g.code === code);
export const permissionCodes = (grants) => new Set(grants.map((g) => g.code));

/** A user may only grant permissions they hold themselves. */
export function missingForGrant(actorGrants, rolePermissions) {
  const held = permissionCodes(actorGrants);
  return rolePermissions.filter((c) => !held.has(c));
}

export function buildNavigation(grants) {
  const modules = [];
  for (const m of NAVIGATION_MODULES) {
    const matched = grants.filter((g) => m.prefixes.some((p) => g.code.startsWith(p)));
    if (!matched.length) continue;
    const actions = [...new Set(matched.map((g) => g.code.split('.').pop()))];
    const types = [...new Set(matched.map((g) => g.scope.type))];
    modules.push({
      key: m.key,
      labelKey: `navigation.${m.key}`,
      path: m.path,
      actions,
      scope: types.length === 1 ? { type: types[0] } : { type: 'mixed', types },
    });
  }
  return modules;
}
