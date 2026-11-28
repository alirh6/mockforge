import { z } from 'zod';
import { LLM_PROVIDER_IDS, LLM_PROVIDER_PRESETS, type LlmProviderId } from './llm-providers';

/**
 * Validation + normalization for LLM provider endpoint configuration.
 * Enforces: absolute http(s) URLs, no embedded credentials/query/fragment,
 * HTTPS for cloud providers (opt-out via allowInsecureBase for local
 * gateways), and API-key presence for providers that require one.
 */

export class InvalidBaseUrlError extends Error {
  readonly raw: string;
  readonly reason: string;

  constructor(raw: string, reason: string) {
    super(`Invalid provider baseUrl '${raw}': ${reason}`);
    this.name = 'InvalidBaseUrlError';
    this.raw = raw;
    this.reason = reason;
  }
}

/** Validates and returns the parsed URL, throwing InvalidBaseUrlError on failure. */
export function parseBaseUrl(raw: string): URL {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new InvalidBaseUrlError(raw, 'must be a non-empty absolute http(s) URL');
  }
  if (/\s/.test(trimmed)) {
    throw new InvalidBaseUrlError(raw, 'must not contain whitespace');
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new InvalidBaseUrlError(raw, 'must be an absolute http(s) URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new InvalidBaseUrlError(raw, 'protocol must be http or https');
  }
  if (url.username.length > 0 || url.password.length > 0) {
    throw new InvalidBaseUrlError(raw, 'must not embed credentials (user:pass@host)');
  }
  if (url.search.length > 0) {
    throw new InvalidBaseUrlError(raw, 'must not contain a query string');
  }
  if (url.hash.length > 0) {
    throw new InvalidBaseUrlError(raw, 'must not contain a fragment');
  }
  return url;
}

/**
 * Normalizes a base URL: trims whitespace and trailing slashes, lowercases
 * the host (URL does this), and removes default ports (443/https, 80/http).
 */
export function normalizeBaseUrl(raw: string): string {
  const url = parseBaseUrl(raw);
  const isDefaultPort =
    (url.protocol === 'https:' && url.port === '443') || (url.protocol === 'http:' && url.port === '80');
  const hostPort = isDefaultPort ? url.hostname : url.host;
  const path = url.pathname.replace(/\/+$/, '');
  return `${url.protocol}//${hostPort}${path}`;
}

const baseDraftShape = {
  label: z.string().trim().min(1, 'label is required').max(64),
  provider: z.enum(LLM_PROVIDER_IDS),
  baseUrl: z.string().trim().max(2048).optional(),
  /** Plaintext API key — accepted only at the write boundary, never persisted. */
  apiKey: z.string().min(1).max(4096).optional(),
  model: z.string().trim().min(1).max(128),
  temperature: z.number().min(0).max(2).default(0.7),
  topP: z.number().min(0).max(1).default(1),
  maxOutputTokens: z.number().int().min(64).max(200_000).default(2048),
  requestTimeoutMs: z.number().int().min(1_000).max(300_000).default(60_000),
  maxRetries: z.number().int().min(0).max(10).default(3),
  allowInsecureBase: z.boolean().default(false),
};

function refineProviderRules(
  draft: {
    provider: LlmProviderId;
    baseUrl?: string;
    apiKey?: string;
    allowInsecureBase: boolean;
  },
  ctx: z.RefinementCtx,
): void {
  const preset = LLM_PROVIDER_PRESETS[draft.provider];
  const rawUrl = draft.baseUrl ?? preset.defaultBaseUrl;

  if (draft.provider === 'custom' && rawUrl.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['baseUrl'],
      message: 'baseUrl is required for custom providers',
    });
    return;
  }

  let url: URL;
  try {
    url = parseBaseUrl(rawUrl);
  } catch (cause) {
    const reason = cause instanceof InvalidBaseUrlError ? cause.reason : 'must be an absolute http(s) URL';
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['baseUrl'], message: reason });
    return;
  }

  if (url.protocol === 'http:' && !preset.allowInsecureBase && draft.allowInsecureBase !== true) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['baseUrl'],
      message: `${preset.displayName} endpoints must use https; set allowInsecureBase=true to permit local gateways`,
    });
  }

  if (preset.requiresApiKey && (draft.apiKey === undefined || draft.apiKey.length === 0)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['apiKey'],
      message: `${preset.displayName} requires an API key`,
    });
  }
}

/** Full draft schema used when creating/updating a provider config. */
export const llmProviderConfigDraftSchema = z.object(baseDraftShape).superRefine(refineProviderRules);

/** Patch schema: every field optional, no defaults injected, structural rules only. */
export const llmProviderConfigPatchSchema = z.object({
  label: z.string().trim().min(1).max(64).optional(),
  provider: z.enum(LLM_PROVIDER_IDS).optional(),
  baseUrl: z.string().trim().max(2048).optional(),
  apiKey: z.string().min(1).max(4096).optional(),
  model: z.string().trim().min(1).max(128).optional(),
  temperature: z.number().min(0).max(2).optional(),
  topP: z.number().min(0).max(1).optional(),
  maxOutputTokens: z.number().int().min(64).max(200_000).optional(),
  requestTimeoutMs: z.number().int().min(1_000).max(300_000).optional(),
  maxRetries: z.number().int().min(0).max(10).optional(),
  allowInsecureBase: z.boolean().optional(),
});

export type LlmProviderConfigDraftInput = z.input<typeof llmProviderConfigDraftSchema>;
export type LlmProviderConfigDraft = z.output<typeof llmProviderConfigDraftSchema>;
export type LlmProviderConfigPatch = z.infer<typeof llmProviderConfigPatchSchema>;
