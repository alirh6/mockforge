import { loadAppEnv, type AppEnv } from '@mockforge/config';
import { z } from 'zod';

const emptyToUndefined = (value: unknown): unknown =>
  typeof value === 'string' && value.trim().length === 0 ? undefined : value;

const serverEnvSchema = z.object({
  PORT: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(65_535).default(8787)),
  HOST: z.preprocess(emptyToUndefined, z.string().min(1).default('127.0.0.1')),
});

export interface ApiEnv {
  app: AppEnv;
  server: z.output<typeof serverEnvSchema>;
}

export class ApiEnvValidationError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Invalid API environment: ${issues.join('; ')}`);
    this.name = 'ApiEnvValidationError';
    this.issues = issues;
  }
}

/** Loads shared app env (config package) plus server-specific variables. */
export function loadApiEnv(source: Record<string, string | undefined> = process.env): ApiEnv {
  const app = loadAppEnv(source);
  const server = serverEnvSchema.safeParse(source);
  if (!server.success) {
    const issues = server.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new ApiEnvValidationError(issues);
  }
  return { app, server: server.data };
}
