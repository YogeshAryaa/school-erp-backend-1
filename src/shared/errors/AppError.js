export class AppError extends Error {
  constructor(status, code, message, details = []) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.isOperational = true;
  }
  static badRequest(message = 'Malformed request.', code = 'BAD_REQUEST', details) { return new AppError(400, code, message, details); }
  static validation(details = []) { return new AppError(400, 'VALIDATION_ERROR', 'The request could not be validated.', details); }
  static unauthorized(message = 'Authentication is required.', code = 'UNAUTHENTICATED') { return new AppError(401, code, message); }
  static forbidden(message = 'You do not have permission to perform this action.', code = 'FORBIDDEN') { return new AppError(403, code, message); }
  static notFound(message = 'Resource not found.') { return new AppError(404, 'NOT_FOUND', message); }
  static conflict(message = 'Resource conflict.', code = 'CONFLICT') { return new AppError(409, code, message); }
  static tooMany(message = 'Too many requests. Try again later.', code = 'RATE_LIMITED') { return new AppError(429, code, message); }
}
