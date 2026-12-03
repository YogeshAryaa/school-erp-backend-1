import { AppError } from '../shared/errors/AppError.js';
export const notFound = (req, res, next) => next(AppError.notFound('Route not found.'));
