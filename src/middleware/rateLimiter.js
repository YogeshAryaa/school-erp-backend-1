import rateLimit from 'express-rate-limit';
import { AppError } from '../shared/errors/AppError.js';

export const createLimiter = ({ windowMs, max }) => rateLimit({
  windowMs, max, standardHeaders: true, legacyHeaders: false,
  handler: (req, res, next) => next(AppError.tooMany()),
});
