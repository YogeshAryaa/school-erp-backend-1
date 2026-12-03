import { AppError } from '../shared/errors/AppError.js';
import { isAllowedOrigin } from '../config/security.js';

/** Cookie-authenticated endpoints: cross-origin browser POSTs always carry Origin; reject those not on the allowlist. SameSite=strict is the second layer. */
export function csrfOrigin(req, res, next) {
  const origin = req.get('origin');
  return isAllowedOrigin(origin) ? next() : next(AppError.forbidden('Origin not allowed.'));
}
