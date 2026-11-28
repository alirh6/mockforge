export type LlmErrorCode =
  | 'AUTH_FAILED'
  | 'RATE_LIMITED'
  | 'UPSTREAM_ERROR'
  | 'TIMEOUT'
  | 'UNREACHABLE'
  | 'INVALID_RESPONSE'
  | 'ABORTED'
  | 'NO_CANDIDATE_CONFIGS';

export class LlmError extends Error {
  readonly code: LlmErrorCode;
  readonly httpStatus: number | null;
  readonly attempts: number;

  constructor(
    code: LlmErrorCode,
    message: string,
    httpStatus: number | null = null,
    attempts = 1,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'LlmError';
    this.code = code;
    this.httpStatus = httpStatus;
    this.attempts = attempts;
  }
}

/** Transient failures eligible for retry/failover per the shared retry policy. */
export function isTransientLlmError(error: LlmError): boolean {
  switch (error.code) {
    case 'RATE_LIMITED':
    case 'UPSTREAM_ERROR':
    case 'TIMEOUT':
    case 'UNREACHABLE':
      return true;
    default:
      return false;
  }
}

export function mapHttpStatusToLlmCode(status: number): LlmErrorCode {
  if (status === 401 || status === 403) {
    return 'AUTH_FAILED';
  }
  if (status === 429) {
    return 'RATE_LIMITED';
  }
  if (status >= 500) {
    return 'UPSTREAM_ERROR';
  }
  return 'UPSTREAM_ERROR';
}

/** Maps an unknown throw into an LlmError without leaking transport details. */
export function toLlmError(cause: unknown, attempts = 1): LlmError {
  if (cause instanceof LlmError) {
    return cause;
  }
  const message = cause instanceof Error ? cause.message : 'Unknown LLM transport failure';
  return new LlmError('UNREACHABLE', message, null, attempts, { cause });
}
