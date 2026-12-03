import { asyncHandler } from '../../shared/utils/asyncHandler.js';
import { ok } from '../../shared/utils/response.js';
import { refreshCookieName, refreshCookieOptions } from '../../config/security.js';
import { auditContext } from '../../middleware/requestContext.js';
import { publicUser } from '../users/model.js';
import { buildNavigation } from '../permissions/service.js';
import * as service from './service.js';

const ctxOf = (req) => ({ ...auditContext(req), userAgent: req.get('user-agent') });
const sendSession = (res, { refreshToken, ...rest }, status = 200) => {
  res.cookie(refreshCookieName, refreshToken, refreshCookieOptions());
  return ok(res, rest, { status });
};

export const login = asyncHandler(async (req, res) => sendSession(res, await service.login(req.body, ctxOf(req))));
export const refresh = asyncHandler(async (req, res) => sendSession(res, await service.refresh(req.cookies?.[refreshCookieName], ctxOf(req))));
export const logout = asyncHandler(async (req, res) => {
  await service.logout(req.auth, ctxOf(req));
  res.clearCookie(refreshCookieName, { ...refreshCookieOptions(), maxAge: undefined });
  return ok(res, { loggedOut: true });
});
export const logoutAll = asyncHandler(async (req, res) => {
  await service.logoutAll(req.auth, ctxOf(req));
  res.clearCookie(refreshCookieName, { ...refreshCookieOptions(), maxAge: undefined });
  return ok(res, { loggedOut: true });
});
export const me = asyncHandler(async (req, res) =>
  ok(res, { user: publicUser(req.auth.user), schoolId: req.auth.schoolId, roles: req.access.roles.map((r) => r.key) }));
export const updateMe = asyncHandler(async (req, res) => ok(res, { user: await service.updateMe(req.auth, req.body, ctxOf(req)) }));
export const myPermissions = asyncHandler(async (req, res) =>
  ok(res, { roles: req.access.roles, grants: req.access.grants.map(({ code, scope }) => ({ code, scope })) }));
export const myNavigation = asyncHandler(async (req, res) =>
  ok(res, {
    user: { id: req.auth.userId, name: req.auth.user.name, preferredLanguage: req.auth.user.preferredLanguage },
    roles: req.access.roles.map((r) => r.key),
    modules: buildNavigation(req.access.grants),
  }));
export const changePassword = asyncHandler(async (req, res) => { await service.changePassword(req.auth, req.body, ctxOf(req)); return ok(res, { changed: true }); });
export const forgotPassword = asyncHandler(async (req, res) => {
  await service.forgotPassword(req.body, ctxOf(req));
  return ok(res, { message: 'If the account exists, reset instructions have been sent.' });
});
export const resetPassword = asyncHandler(async (req, res) => { await service.resetPassword(req.body, ctxOf(req)); return ok(res, { reset: true }); });
export const sessions = asyncHandler(async (req, res) => ok(res, { sessions: await service.listSessions(req.auth) }));
