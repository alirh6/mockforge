import { providerSettingsSchema, type ChatCompletionRequest, type ChatMessage, type ProviderSettings } from '@mockforge/llm';
import { LlmError, OpenAiCompatibleClient, type LlmClientOptions, type LlmCompletion, type LlmFetch, type TokenUsageRecord } from '@mockforge/llm';
import { PREFERENCES_SINGLETON_ID } from '@mockforge/db';
import { ConfigServiceError } from '@mockforge/config';
import type { PrismaClient } from '@prisma/client';
import type { SecretBox } from '@mockforge/crypto';

/**
 * LLM orchestration: resolves usable provider configurations (decrypted at
 * call time, default config first), and streams with config failover — a
 * failing candidate is abandoned before any content reaches the client and
 * the next candidate takes over. Undecryptable configs are skipped with a
 * status event rather than failing the session.
 */

export interface OrchestratorDeps extends LlmClientOptions {
  prisma: PrismaClient;
  secrets: SecretBox;
  fetchImpl?: LlmFetch;
  sleepImpl?: (ms: number) => Promise<void>;
}

export type OrchestratorStreamEvent =
  | { type: 'status'; event: 'failover' | 'skipped-config'; configId: string; label: string; reason: string }
  | { type: 'delta'; content: string; configId: string }
  | {
      type: 'done';
      configId: string;
      label: string;
      model: string;
      finishReason: string;
      usage: TokenUsageRecord;
      attempts: number;
    }
  | { type: 'error'; error: LlmError };

export interface OrchestratorCallResult {
  content: string;
  model: string;
  finishReason: string;
  usage: TokenUsageRecord;
  attempts: number;
  configId: string;
  label: string;
  failovers: number;
}

interface Candidate {
  settings: ProviderSettings;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function extractUpstreamErrorMessage(error: unknown): string | null {
  if (!isRecord(error)) {
    return null;
  }
  const message = error.message;
  return typeof message === 'string' && message.length > 0 ? message : 'provider error';
}

export class LlmOrchestrator {
  private readonly deps: OrchestratorDeps;

  constructor(deps: OrchestratorDeps) {
    this.deps = deps;
  }

  /** Builds transport settings from a stored config; decrypts the key when present. */
  private buildSettings(row: {
    id: string;
    label: string;
    provider: string;
    baseUrl: string;
    apiKeyCipher: string | null;
    model: string;
    temperature: number;
    topP: number;
    maxOutputTokens: number;
    requestTimeoutMs: number;
    maxRetries: number;
  }): ProviderSettings {
    const apiKey =
      row.apiKeyCipher !== null
        ? this.deps.secrets.decryptSecret(row.apiKeyCipher, `mf:llm-config:${row.id}`)
        : undefined;
    return providerSettingsSchema.parse({
      configId: row.id,
      label: row.label,
      provider: row.provider,
      baseUrl: row.baseUrl,
      ...(apiKey !== undefined ? { apiKey } : {}),
      model: row.model,
      temperature: row.temperature,
      topP: row.topP,
      maxOutputTokens: row.maxOutputTokens,
      requestTimeoutMs: row.requestTimeoutMs,
      maxRetries: row.maxRetries,
      // OpenAI's current chat models reject `max_tokens`; the compat field is
      // chosen per provider. Groq/Ollama/custom gateways use max_tokens.
      maxTokensParam: row.provider === 'openai' ? 'max_completion_tokens' : 'max_tokens',
      includeStreamOptions: row.provider === 'openai' || row.provider === 'groq',
    });
  }

  /** Default config first, then the rest; undecryptable rows are skipped. */
  private async resolveCandidates(): Promise<{ candidates: Candidate[]; skipped: Array<{ configId: string; label: string; reason: string }> }> {
    const rows = await this.deps.prisma.llmConfig.findMany({
      where: { preferencesId: PREFERENCES_SINGLETON_ID },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
    });
    const candidates: Candidate[] = [];
    const skipped: Array<{ configId: string; label: string; reason: string }> = [];
    for (const row of rows) {
      try {
        candidates.push({ settings: this.buildSettings(row) });
      } catch (cause) {
        skipped.push({
          configId: row.id,
          label: row.label,
          reason:
            cause instanceof ConfigServiceError
              ? `undecryptable key (${cause.code}); re-enter the API key`
              : 'invalid provider settings',
        });
      }
    }
    return { candidates, skipped };
  }

  async *stream(
    input: { messages: ChatMessage[]; signal?: AbortSignal },
  ): AsyncGenerator<OrchestratorStreamEvent, void, undefined> {
    const { candidates, skipped } = await this.resolveCandidates();
    for (const item of skipped) {
      yield { type: 'status', event: 'skipped-config', configId: item.configId, label: item.label, reason: item.reason };
    }
    if (candidates.length === 0) {
      yield {
        type: 'error',
        error: new LlmError(
          'NO_CANDIDATE_CONFIGS',
          'No usable LLM configuration. Add a provider config and set it as default.',
        ),
      };
      return;
    }

    let index = 0;
    for (const candidate of candidates) {
      const client = new OpenAiCompatibleClient(candidate.settings, {
        fetchImpl: this.deps.fetchImpl,
        sleepImpl: this.deps.sleepImpl,
      });
      let emittedAny = false;
      try {
        for await (const event of client.stream({ messages: input.messages }, { signal: input.signal })) {
          if (event.type === 'delta') {
            emittedAny = true;
            yield { type: 'delta', content: event.content, configId: candidate.settings.configId };
          } else if (event.type === 'done') {
            yield {
              type: 'done',
              configId: candidate.settings.configId,
              label: candidate.settings.label,
              model: event.model,
              finishReason: event.finishReason,
              usage: event.usage,
              attempts: event.attempts,
            };
            return;
          } else {
            // Client-level error event: failover only if nothing streamed yet.
            if (!emittedAny) {
              throw event.error;
            }
            yield { type: 'error', error: event.error };
            return;
          }
        }
        return;
      } catch (cause) {
        const error =
          cause instanceof LlmError
            ? cause
            : new LlmError('UNREACHABLE', cause instanceof Error ? cause.message : 'Unknown orchestrator failure');
        if (input.signal?.aborted) {
          yield { type: 'error', error: new LlmError('ABORTED', 'Stream aborted by caller') };
          return;
        }
        if (emittedAny) {
          yield { type: 'error', error };
          return;
        }
        if (index < candidates.length - 1) {
          yield {
            type: 'status',
            event: 'failover',
            configId: candidate.settings.configId,
            label: candidate.settings.label,
            reason: error.code,
          };
          index += 1;
          continue;
        }
        yield { type: 'error', error };
        return;
      }
    }
  }

  async complete(input: { messages: ChatMessage[]; signal?: AbortSignal }): Promise<OrchestratorCallResult> {
    const { candidates, skipped } = await this.resolveCandidates();
    if (candidates.length === 0) {
      throw new LlmError('NO_CANDIDATE_CONFIGS', 'No usable LLM configuration. Add a provider config and set it as default.');
    }
    void skipped;
    let failovers = 0;
    let index = 0;
    for (const candidate of candidates) {
      const client = new OpenAiCompatibleClient(candidate.settings, {
        fetchImpl: this.deps.fetchImpl,
        sleepImpl: this.deps.sleepImpl,
      });
      try {
        const completion: LlmCompletion = await client.complete({ messages: input.messages }, { signal: input.signal });
        return {
          content: completion.content,
          model: completion.model,
          finishReason: completion.finishReason,
          usage: completion.usage,
          attempts: completion.attempts,
          configId: candidate.settings.configId,
          label: candidate.settings.label,
          failovers,
        };
      } catch (cause) {
        const error = cause instanceof LlmError ? cause : new LlmError('UNREACHABLE', 'LLM call failed');
        if (input.signal?.aborted) {
          throw new LlmError('ABORTED', 'Request aborted by caller');
        }
        if (index >= candidates.length - 1) {
          throw error;
        }
        failovers += 1;
        index += 1;
        continue;
      }
    }
    throw new LlmError('UNREACHABLE', 'LLM call failed');
  }

  /** Surface for diagnostics/tests: upstream error payload text, redacted. */
  static describeUpstreamError(error: unknown): string | null {
    return extractUpstreamErrorMessage(error);
  }
}
