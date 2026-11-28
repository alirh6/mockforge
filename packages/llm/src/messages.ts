import { LLM_PROVIDER_IDS } from '@mockforge/contracts';
import { z } from 'zod';

/** Chat message and resolved provider settings contracts for the LLM client. */

export const chatRoleSchema = z.enum(['system', 'user', 'assistant']);
export type ChatRole = z.infer<typeof chatRoleSchema>;

export const chatMessageSchema = z.object({
  role: chatRoleSchema,
  content: z.string().min(1).max(100_000),
});
export type ChatMessage = z.infer<typeof chatMessageSchema>;

/**
 * A provider config fully resolved for transport: decrypted key material is
 * carried only in memory, never logged, and validated at this boundary.
 */
export const providerSettingsSchema = z.object({
  configId: z.string().min(1),
  label: z.string().min(1),
  provider: z.enum(LLM_PROVIDER_IDS),
  baseUrl: z.string().min(1),
  apiKey: z.string().min(1).optional(),
  model: z.string().min(1),
  temperature: z.number().min(0).max(2),
  topP: z.number().min(0).max(1),
  maxOutputTokens: z.number().int().min(64).max(200_000),
  requestTimeoutMs: z.number().int().min(1_000).max(300_000),
  maxRetries: z.number().int().min(0).max(10),
  /** OpenAI's newer chat models require `max_completion_tokens`. */
  maxTokensParam: z.enum(['max_tokens', 'max_completion_tokens']).default('max_tokens'),
  /** Whether the provider accepts `stream_options: { include_usage: true }`. */
  includeStreamOptions: z.boolean().default(false),
});
export type ProviderSettings = z.output<typeof providerSettingsSchema>;

export const chatCompletionRequestSchema = z.object({
  messages: z.array(chatMessageSchema).min(1).max(200),
  /** Optional per-request overrides; defaults come from provider settings. */
  temperature: z.number().min(0).max(2).optional(),
  topP: z.number().min(0).max(1).optional(),
  maxOutputTokens: z.number().int().min(64).max(200_000).optional(),
  modelOverride: z.string().min(1).max(128).optional(),
});
export type ChatCompletionRequest = z.infer<typeof chatCompletionRequestSchema>;

export interface CallOptions {
  /** Aborts the in-flight HTTP call (e.g. client disconnect or shutdown). */
  signal?: AbortSignal;
}
