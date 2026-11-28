import type { ZodType } from 'zod';

/**
 * JSON-in-TEXT codecs. Prisma's SQLite connector has no Json column type, so
 * structured payloads are stored as TEXT and parsed/validated on read — a
 * corrupted value surfaces as a typed error instead of silent shape drift.
 */

export class JsonFieldError extends Error {
  readonly field: string;
  readonly raw: string;

  constructor(field: string, raw: string, cause: unknown) {
    super(`Column '${field}' does not contain JSON matching its schema: ${describeCause(cause)}`, { cause });
    this.name = 'JsonFieldError';
    this.field = field;
    this.raw = raw;
  }
}

function describeCause(cause: unknown): string {
  if (typeof cause === 'object' && cause !== null && 'issues' in cause) {
    const issues = (cause as { issues: unknown }).issues;
    if (Array.isArray(issues)) {
      return issues.map(formatIssue).join('; ');
    }
  }
  return cause instanceof Error ? cause.message : String(cause);
}

function formatIssue(issue: unknown): string {
  if (typeof issue === 'object' && issue !== null && 'message' in issue) {
    const path = (issue as { path?: unknown }).path;
    const pathText = Array.isArray(path) ? path.join('.') : '';
    const message = String((issue as { message: unknown }).message);
    return pathText.length > 0 ? `${pathText}: ${message}` : message;
  }
  return String(issue);
}

/**
 * Parses a nullable JSON TEXT column and validates it against `schema`.
 * Null/empty input maps to null; malformed JSON or schema violations throw
 * JsonFieldError naming the column.
 */
export function parseJsonField<T>(field: string, raw: string | null | undefined, schema: ZodType<T>): T | null {
  if (raw === null || raw === undefined || raw === '') {
    return null;
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (cause) {
    throw new JsonFieldError(field, raw, cause);
  }
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new JsonFieldError(field, raw, result.error);
  }
  return result.data;
}
