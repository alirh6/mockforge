import type { ZodType } from 'zod';
import { validationError } from '../errors';

/** Parses an HTTP boundary (body/params/querystring) with a Zod schema. */
export function parseBoundary<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value ?? {});
  if (!result.success) {
    throw validationError('Request payload failed validation.', result.error.flatten());
  }
  return result.data;
}
