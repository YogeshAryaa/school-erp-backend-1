import { describe, it, expect } from 'vitest';
import { investigatorConflict, canReadRestricted, shapeComplaint, canMoveComplaint, canMoveCert, certificateBlockers, canMoveEnquiry, normPhone } from '../../src/modules/casework/rules.js';
import { ROLE_TEMPLATES } from '../../src/shared/permissions/roleTemplates.js';
const by = Object.fromEntries(ROLE_TEMPLATES.map((r) => [r.key, r]));
describe('casework rules', () => {
  it('investigator conflicts, who reads the narrative, what a viewer sees', () => {
    const subjects = [{ staffId: 's1', supervisorId: 'boss' }];
    expect(investigatorConflict({ subjects, investigator: { staffId: 'x', userId: 'u1' }, reporterUserId: 'u1' })).toMatch(/raised/); expect(investigatorConflict({ subjects, investigator: { staffId: 's1', userId: 'u2' }, reporterUserId: 'u9' })).toMatch(/subject/);
    expect(investigatorConflict({ subjects, investigator: { staffId: 'boss', userId: 'u3' }, reporterUserId: 'u9' })).toMatch(/directly supervises/); expect(investigatorConflict({ subjects, investigator: { staffId: 'x', userId: 'u5' }, reporterUserId: 'u9' })).toBeNull();
    const c = { subjectStaffIds: ['s1'], assignedInvestigatorUserId: 'inv', accessGrantedTo: ['lead'] };
    expect([canReadRestricted({ complaint: c, actorId: 'inv', hasRestrictedRight: false }), canReadRestricted({ complaint: c, actorId: 'lead', hasRestrictedRight: false }), canReadRestricted({ complaint: c, actorId: 'hr', hasRestrictedRight: true }), canReadRestricted({ complaint: c, actorId: 'x', hasRestrictedRight: false }), canReadRestricted({ complaint: c, actorId: 'hr', actorStaffId: 's1', hasRestrictedRight: true })]).toEqual([true, true, true, false, false]);
    const doc = { restrictedDescription: 'secret', subjectStaffIds: ['s1'], evidenceDocumentIds: [], accessGrantedTo: [], assignedInvestigatorStaffId: 'i', history: [], reportedBy: 'rep', assignedInvestigatorUserId: 'inv', anonymous: true, status: 'triaged' };
    expect(shapeComplaint({ ...doc }, { restricted: false, isReporter: false })).toEqual({ anonymous: true, status: 'triaged' }); expect(shapeComplaint({ ...doc }, { restricted: true, isReporter: false }).reportedBy).toBeUndefined(); expect(shapeComplaint({ ...doc, anonymous: false }, { restricted: true, isReporter: false }).reportedBy).toBe('rep');
    for (const [a, b] of [['received', 'resolved'], ['received', 'investigating'], ['closed', 'received']]) expect(canMoveComplaint(a, b), `${a}->${b}`).toBe(false);
  });
  it('certificate and enquiry rules', () => {
    expect(certificateBlockers('transfer', { studentStatus: 'active', dues: 0 })).toHaveLength(1); expect(certificateBlockers('transfer', { studentStatus: 'withdrawn', dues: 3 })).toEqual(['There are unpaid fee dues.']); expect(certificateBlockers('bonafide', { studentStatus: 'active', dues: 9 })).toEqual([]);
    expect([canMoveCert('requested', 'approved'), canMoveCert('approved', 'issued'), canMoveCert('requested', 'issued'), canMoveCert('revoked', 'issued')]).toEqual([true, true, false, false]); expect([canMoveEnquiry('new', 'contacted'), canMoveEnquiry('new', 'application_started'), canMoveEnquiry('converted', 'lost')]).toEqual([true, false, false]); expect(normPhone('+91 98765-43210')).toBe('9876543210');
  });
  it('who may do what', () => {
    expect(ROLE_TEMPLATES.filter((r) => r.permissions.includes('grievances.read_restricted')).map((r) => r.key)).toEqual(['HR_MANAGER']); expect(by.PRINCIPAL.permissions).not.toContain('grievances.read_restricted'); expect(by.SCHOOL_ADMIN.permissions).not.toContain('grievances.read_restricted');
    for (const r of ROLE_TEMPLATES) expect(r.permissions.includes('grievances.report'), r.key).toBe(!['PARENT', 'STUDENT'].includes(r.key));
    expect(ROLE_TEMPLATES.filter((r) => r.permissions.includes('certificates.approve')).map((r) => r.key).sort()).toEqual(['PRINCIPAL', 'SCHOOL_ADMIN']); expect(by.OFFICE_MANAGER.permissions).not.toContain('certificates.approve');
  });
});
