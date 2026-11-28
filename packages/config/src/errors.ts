export type ConfigServiceErrorCode =
  | 'VALIDATION_FAILED'
  | 'NOT_FOUND'
  | 'DUPLICATE_LABEL'
  | 'DECRYPTION_FAILED';

export class ConfigServiceError extends Error {
  readonly code: ConfigServiceErrorCode;
  readonly details: unknown;

  constructor(code: ConfigServiceErrorCode, message: string, details?: unknown, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ConfigServiceError';
    this.code = code;
    this.details = details;
  }
}
