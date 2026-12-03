import { Router } from 'express';
import { env } from '../../config/env.js';
import { createLimiter } from '../../middleware/rateLimiter.js';
import { validateRequest } from '../../middleware/validateRequest.js';
import { authenticate } from '../../middleware/authenticate.js';
import { withAccess } from '../../middleware/authorize.js';
import { csrfOrigin } from '../../middleware/csrfOrigin.js';
import * as c from './controller.js';
import * as v from './validation.js';

const router = Router();
const authLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: env.AUTH_RATE_LIMIT_MAX });

router.post('/login', authLimiter, validateRequest({ body: v.loginBody }), c.login);
router.post('/refresh', authLimiter, csrfOrigin, c.refresh);
router.post('/forgot-password', authLimiter, validateRequest({ body: v.forgotBody }), c.forgotPassword);
router.post('/reset-password', authLimiter, validateRequest({ body: v.resetBody }), c.resetPassword);

router.use(authenticate);
router.post('/logout', c.logout);
router.post('/logout-all', c.logoutAll);
router.get('/sessions', c.sessions);
router.post('/change-password', authLimiter, validateRequest({ body: v.changePasswordBody }), c.changePassword);
router.patch('/me', validateRequest({ body: v.updateMeBody }), c.updateMe);
router.get('/me', withAccess, c.me);
router.get('/me/permissions', withAccess, c.myPermissions);
router.get('/me/navigation', withAccess, c.myNavigation);

export default router;
