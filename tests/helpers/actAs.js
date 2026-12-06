import { vi } from 'vitest';
import { Session } from '../../src/modules/auth/session.model.js';
import { User } from '../../src/modules/users/model.js';
import { RoleAssignment } from '../../src/modules/roles/assignment.model.js';
import { AuditLog } from '../../src/modules/audit/model.js';
import { signAccessToken } from '../../src/modules/auth/tokens.js';

export const SCHOOL = '64b7f0c2a1b2c3d4e5f60001';
export const OTHER_SCHOOL = '64b7f0c2a1b2c3d4e5f60002';
export const USER = '64b7f0c2a1b2c3d4e5f60010';
export const SOME_ID = '64b7f0c2a1b2c3d4e5f60099';

/** Stubs the DB lookups used by authenticate/authorize so route-level authz + validation can be tested without MongoDB. */
export function actAs(permissions, { scope = 'school' } = {}) {
  const sid = '64b7f0c2a1b2c3d4e5f60020';
  vi.spyOn(Session, 'findOne').mockReturnValue({ lean: async () => ({ _id: sid }) });
  vi.spyOn(User, 'findOne').mockReturnValue({ lean: async () => ({ _id: USER, schoolId: SCHOOL, name: 'Tester', status: 'active', preferredLanguage: 'en' }) });
  vi.spyOn(RoleAssignment, 'find').mockReturnValue({ populate: () => ({ lean: async () => [{
    _id: '64b7f0c2a1b2c3d4e5f60030', scope: { type: scope }, revokedAt: null, effectiveFrom: new Date('2020-01-01'), effectiveTo: null,
    roleId: { _id: '64b7f0c2a1b2c3d4e5f60040', key: 'TEST', name: 'Test', status: 'active', permissions },
  }] }) });
  vi.spyOn(AuditLog, 'create').mockResolvedValue({});
  return `Bearer ${signAccessToken({ userId: USER, sessionId: sid, schoolId: SCHOOL })}`;
}
