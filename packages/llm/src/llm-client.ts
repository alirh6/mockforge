import { computeRetryDelayMs, executeWithRetry } from '@mockforge/contracts';
import { LLM_PROVIDER_PRESETS } from '@mockforge/contracts';
import { isTransientLlmError, LlmError, mapHttpStatusToLlmCode } from './errors';
import type { CallOptions, ChatCompletionRequest, ProviderSettings } from './messages';
import { SseAbortedError, SseStallError, parseSseStream } from './sse-parser';
import { buildEstimatedUsage, estimatePromptTokens, estimateTokens, type TokenUsageRecord } from './usage';

export type LlmFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface LlmClientOptions {
  fetchImpl?: LlmFetch;
  sleepImpl?: (ms: number) => Promise<void>;
}

export interface LlmCompletion {
  content: string;
  model: string;
  finishReason: string;
  usage: TokenUsageRecord;
  attempts: number;
}

export type LlmStreamEvent =
  | { type: 'delta'; content: string }
  | { type: 'done'; model: string; finishReason: string; usage: TokenUsageRecord; attempts: number }
  | { type: 'error'; error: LlmError };

interface RawUsageShape {
  prompt_tokens?: unknown;
  completion_tokens?: unknown;
}

function extractUsage(raw: unknown): TokenUsageRecord | null {
  if (typeof raw !== 'object' || raw === null) {
    return null;
  }
  const usage = raw as RawUsageShape;
  if (typeof usage.prompt_tokens !== 'number' || typeof usage.completion_tokens !== 'number') {
    return null;
  }
  if (!Number.isFinite(usage.prompt_tokens) || !Number.isFinite(usage.completion_tokens)) {
    return null;
  }
  return {
    promptTokens: Math.max(0, Math.round(usage.prompt_tokens)),
    completionTokens: Math.max(0, Math.round(usage.completion_tokens)),
    estimated: false,
  };
}

interface RawChunkShape {
  model?: unknown;
  choices?: unknown;
  usage?: unknown;
  error?: unknown;
}

interface ParsedChunk {
  model: string | null;
  deltaContent: string | null;
  finishReason: string | null;
  usage: TokenUsageRecord | null;
  upstreamErrorMessage: string | null;
}

function parseChunk(payload: string): ParsedChunk {
  let raw: unknown;
  try {
    raw = JSON.parse(payload);
  } catch (cause) {
    throw new LlmError(
      'INVALID_RESPONSE',
      `Stream chunk is not valid JSON: ${payload.slice(0, 180)}`,
      200,
      1,
      { cause },
    );
  }
  if (typeof raw !== 'object' || raw === null) {
    throw new LlmError('INVALID_RESPONSE', 'Stream chunk is not a JSON object', 200);
  }
  const chunk = raw as RawChunkShape;
  if (chunk.error !== undefined && chunk.error !== null) {
    const message =
      typeof chunk.error === 'object' && chunk.error !== null && typeof (chunk.error as { message?: unknown }).message === 'string'
        ? (chunk.error as { message: string }).message
        : 'Provider reported a streaming error';
    return { model: null, deltaContent: null, finishReason: null, usage: null, upstreamErrorMessage: message };
  }
  const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
  const first = choices[0];
  let deltaContent: string | null = null;
  let finishReason: string | null = null;
  if (typeof first === 'object' && first !== null) {
    const choice = first as { delta?: unknown; message?: unknown; finish_reason?: unknown };
    if (typeof choice.delta === 'object' && choice.delta !== null) {
      const content = (choice.delta as { content?: unknown }).content;
      if (typeof content === 'string') {
        deltaContent = content;
      }
    } else if (typeof choice.message === 'object' && choice.message !== null) {
      // Some OpenAI-compatible gateways answer the streaming endpoint with a
      // non-delta `message` body. Treat it as a single full-content delta so
      // the reply is not silently dropped.
      const content = (choice.message as { content?: unknown }).content;
      if (typeof content === 'string') {
        deltaContent = content;
      }
    }
    if (typeof choice.finish_reason === 'string') {
      finishReason = choice.finish_reason;
    }
  }
  return {
    model: typeof chunk.model === 'string' ? chunk.model : null,
    deltaContent,
    finishReason,
    usage: extractUsage(chunk.usage),
    upstreamErrorMessage: null,
  };
}

interface CompletionPayload {
  content: string;
  model: string;
  finishReason: string;
  usage: TokenUsageRecord;
}

const RETRY_BASE_DELAY_MS = 250;
const RETRY_MAX_DELAY_MS = 4_000;

/**
 * Unified OpenAI-compatible chat client (OpenAI, Groq, Ollama, custom
 * gateways). Transient failures are retried with exponential backoff and
 * jitter; streaming retries only before the first delta is emitted — once
 * content has streamed to the caller, any failure is terminal (the HTTP
 * layer surfaces it as an error event and the partial content is persisted).
 */
export class OpenAiCompatibleClient {
  private readonly settings: ProviderSettings;
  private readonly fetchImpl: LlmFetch;
  private readonly sleepImpl: (ms: number) => Promise<void>;

  constructor(settings: ProviderSettings, options: LlmClientOptions = {}) {
    this.settings = settings;
    this.fetchImpl = options.fetchImpl ?? ((url, init) => globalThis.fetch(url, init));
    this.sleepImpl = options.sleepImpl ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  }

  private get chatUrl(): string {
    return `${this.settings.baseUrl.replace(/\/+$/, '')}/chat/completions`;
  }

  private buildHeaders(): Record<string, string> {
    const preset = LLM_PROVIDER_PRESETS[this.settings.provider];
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json',
      'user-agent': 'MockForge-Orchestrator/0.1',
    };
    if (this.settings.apiKey !== undefined && preset.authScheme !== 'none') {
      headers.authorization = `Bearer ${this.settings.apiKey}`;
    }
    return headers;
  }

  private buildBody(request: ChatCompletionRequest, stream: boolean): string {
    const body: Record<string, unknown> = {
      model: request.modelOverride ?? this.settings.model,
      messages: request.messages,
      temperature: request.temperature ?? this.settings.temperature,
      top_p: request.topP ?? this.settings.topP,
      [this.settings.maxTokensParam]: request.maxOutputTokens ?? this.settings.maxOutputTokens,
      stream,
    };
    if (stream && this.settings.includeStreamOptions) {
      body.stream_options = { include_usage: true };
    }
    return JSON.stringify(body);
  }

  private async fetchWithTimeout(
    request: ChatCompletionRequest,
    stream: boolean,
    controller: AbortController,
    callSignal?: AbortSignal,
  ): Promise<Response> {
    const onCallAbort = (): void => controller.abort();
    if (callSignal?.aborted) {
      controller.abort();
    } else {
      callSignal?.addEventListener('abort', onCallAbort, { once: true });
    }
    const timer = setTimeout(() => controller.abort(), this.settings.requestTimeoutMs);
    try {
      return await this.fetchImpl(this.chatUrl, {
        method: 'POST',
        headers: this.buildHeaders(),
        body: this.buildBody(request, stream),
        signal: controller.signal,
      });
    } catch (cause) {
      if (controller.signal.aborted && callSignal?.aborted !== true) {
        throw new LlmError('TIMEOUT', `No response within ${this.settings.requestTimeoutMs}ms`, null, 1, { cause });
      }
      throw cause;
    } finally {
      clearTimeout(timer);
      callSignal?.removeEventListener('abort', onCallAbort);
    }
  }

  private classifyTransportFailure(cause: unknown, callSignal: AbortSignal | undefined): LlmError {
    if (callSignal?.aborted) {
      return new LlmError('ABORTED', 'Request aborted by caller');
    }
    if (cause instanceof LlmError) {
      return cause;
    }
    return new LlmError('UNREACHABLE', cause instanceof Error ? cause.message : 'Network failure', null, 1, {
      cause,
    });
  }

  async complete(request: ChatCompletionRequest, options: CallOptions = {}): Promise<LlmCompletion> {
    let attemptCount = 0;
    let outcome: { result: CompletionPayload; attempts: number };
    try {
      outcome = await executeWithRetry<CompletionPayload, LlmError>(
        async () => {
          attemptCount += 1;
          const controller = new AbortController();
          try {
            const response = await this.fetchWithTimeout(request, false, controller, options.signal);
            if (!response.ok) {
              throw new LlmError(
                mapHttpStatusToLlmCode(response.status),
                `Chat completions returned HTTP ${response.status}`,
                response.status,
              );
            }
            const payload: unknown = await response.json().catch(() => null);
            if (typeof payload !== 'object' || payload === null) {
              throw new LlmError('INVALID_RESPONSE', 'Chat completions response is not a JSON object', response.status);
            }
            const choices = (payload as { choices?: unknown }).choices;
            const first = Array.isArray(choices) ? choices[0] : undefined;
            const message =
              typeof first === 'object' && first !== null
                ? (first as { message?: unknown }).message
                : undefined;
            const content =
              typeof message === 'object' && message !== null
                ? (message as { content?: unknown }).content
                : undefined;
            if (typeof content !== 'string') {
              throw new LlmError('INVALID_RESPONSE', 'Chat completions response has no message content', response.status);
            }
            const finishReason =
              typeof first === 'object' && first !== null && typeof (first as { finish_reason?: unknown }).finish_reason === 'string'
                ? (first as { finish_reason: string }).finish_reason
                : 'stop';
            const model =
              typeof (payload as { model?: unknown }).model === 'string'
                ? ((payload as { model: string }).model)
                : this.settings.model;
            const usage =
              extractUsage((payload as { usage?: unknown }).usage) ??
              buildEstimatedUsage(request.messages, content);
            return { content, model, finishReason, usage };
          } catch (cause) {
            throw this.classifyTransportFailure(cause, options.signal);
          }
        },
        {
          retries: this.settings.maxRetries,
          baseDelayMs: RETRY_BASE_DELAY_MS,
          maxDelayMs: RETRY_MAX_DELAY_MS,
          shouldRetry: isTransientLlmError,
          sleep: this.sleepImpl,
        },
      );
    } catch (cause) {
      // Surface the total attempt count on the terminal error.
      if (cause instanceof LlmError && cause.attempts !== attemptCount) {
        throw new LlmError(cause.code, cause.message, cause.httpStatus, attemptCount, { cause });
      }
      throw cause;
    }

    return { ...outcome.result, attempts: outcome.attempts };
  }

  async *stream(request: ChatCompletionRequest, options: CallOptions = {}): AsyncGenerator<LlmStreamEvent, void, undefined> {
    const maxAttempts = this.settings.maxRetries + 1;
    let attempt = 0;

    for (;;) {
      attempt += 1;
      const controller = new AbortController();
      let emittedAny = false;
      try {
        const response = await this.fetchWithTimeout(request, true, controller, options.signal);
        if (!response.ok) {
          const bodyText = await response.text().catch(() => '');
          throw new LlmError(
            mapHttpStatusToLlmCode(response.status),
            `Chat completions (stream) returned HTTP ${response.status}${bodyText ? `: ${bodyText.slice(0, 300)}` : ''}`,
            response.status,
          );
        }
        if (response.body === null) {
          throw new LlmError('INVALID_RESPONSE', 'Streaming response has no body', response.status);
        }

        let content = '';
        let finishReason: string | null = null;
        let usage: TokenUsageRecord | null = null;
        let model = this.settings.model;

        for await (const payload of parseSseStream(response.body, {
          idleTimeoutMs: this.settings.requestTimeoutMs,
          signal: options.signal,
        })) {
          if (options.signal?.aborted) {
            throw new LlmError('ABORTED', 'Stream aborted by caller');
          }
          if (payload === '[DONE]') {
            break;
          }
          const chunk = parseChunk(payload);
          if (chunk.upstreamErrorMessage !== null) {
            throw new LlmError('UPSTREAM_ERROR', `Provider streaming error: ${chunk.upstreamErrorMessage}`, 200);
          }
          if (chunk.model !== null) {
            model = chunk.model;
          }
          if (chunk.deltaContent !== null && chunk.deltaContent.length > 0) {
            emittedAny = true;
            content += chunk.deltaContent;
            yield { type: 'delta', content: chunk.deltaContent };
          }
          if (chunk.finishReason !== null) {
            finishReason = chunk.finishReason;
          }
          if (chunk.usage !== null) {
            usage = chunk.usage;
          }
        }

        const finalUsage =
          usage ?? buildEstimatedUsage(request.messages, content);
        yield {
          type: 'done',
          model,
          finishReason: finishReason ?? 'stop',
          usage: finalUsage,
          attempts: attempt,
        };
        return;
      } catch (cause) {
        const error = this.classifyTransportFailure(cause, options.signal);
        const abortedByCaller = options.signal?.aborted === true || cause instanceof SseAbortedError;
        const terminalError = abortedByCaller
          ? new LlmError('ABORTED', 'Stream aborted by caller')
          : cause instanceof SseStallError
            ? new LlmError('TIMEOUT', cause.message, null, attempt, { cause })
            : error;
        const withAttempts =
          terminalError.attempts === attempt
            ? terminalError
            : new LlmError(terminalError.code, terminalError.message, terminalError.httpStatus, attempt, {
                cause: terminalError,
              });
        controller.abort();
        if (abortedByCaller || emittedAny || attempt >= maxAttempts || !isTransientLlmError(withAttempts)) {
          yield { type: 'error', error: withAttempts };
          return;
        }
        await this.sleepImpl(computeRetryDelayMs(attempt, { baseDelayMs: RETRY_BASE_DELAY_MS, maxDelayMs: RETRY_MAX_DELAY_MS }));
      }
    }
  }
}

export { estimatePromptTokens, estimateTokens };
