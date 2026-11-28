import { z } from 'zod';

/**
 * Process-level environment configuration. Every MockForge entry point
 * (seed, verification, Phase 2 API server) loads env through this schema so
 * malformed configuration fails fast with a precise message.
 */

const emptyToUndefined = (value: unknown): unknown =>
  typeof value === 'string' && value.trim().length === 0 ? undefined : value;

/** Treats blank strings as unset so defaults apply. */
const optionalNonEmptyString = z.preprocess(emptyToUndefined, z.string().min(1).optional());

const appEnvSchema = z.object({
  NODE_ENV: z.preprocess(emptyToUndefined, z.enum(['development', 'test', 'production']).default('development')),
  DATABASE_URL: z.preprocess(emptyToUndefined, z.string().min(1).default('file:./dev.db')),
  MOCKFORGE_MASTER_KEY: optionalNonEmptyString,
  MOCKFORGE_MASTER_KEY_FILE: optionalNonEmptyString,
  LOG_LEVEL: z.preprocess(emptyToUndefined, z.enum(['debug', 'info', 'warn', 'error']).default('info')),
});

export type AppEnv = z.output<typeof appEnvSchema>;

export class EnvValidationError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Invalid environment configuration: ${issues.join('; ')}`);
    this.name = 'EnvValidationError';
    this.issues = issues;
  }
}

/** Validates `source` (default: process.env) into a frozen AppEnv record. */
export function loadAppEnv(source: Record<string, string | undefined> = process.env): AppEnv {
  const result = appEnvSchema.safeParse(source);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`);
    throw new EnvValidationError(issues);
  }
  return Object.freeze(result.data);
}
