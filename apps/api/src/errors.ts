export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function notFoundError(what: string): AppError {
  return new AppError(404, 'NOT_FOUND', `${what} was not found.`);
}

export function validationError(message: string, details?: unknown): AppError {
  return new AppError(400, 'VALIDATION_FAILED', message, details);
}

export function conflictError(message: string, details?: unknown): AppError {
  return new AppError(409, 'CONFLICT', message, details);
}
