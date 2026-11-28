import { executeWithRetry, LLM_PROVIDER_PRESETS, type LlmProviderId } from '@mockforge/contracts';

/**
 * OpenAI-compatibility probe for provider endpoints. Performs GET
 * {baseUrl}/models with bearer auth (when configured) and classifies the
 * outcome. The probe is deliberately dependency-free (injectable fetch) and
 * never leaks the API key into errors or results.
 */

export type ProbeStatus =
  | 'ok'
  | 'auth_failed'
  | 'endpoint_not_found'
  | 'rate_limited'
  | 'upstream_error'
  | 'unreachable'
  | 'timeout'
  | 'invalid_response';

export interface ProbeFetchResponse {
  ok: boolean;
  status: number;
  statusText: string;
  json: () => Promise<unknown>;
}

export type ProbeFetch = (
  url: string,
  init: { method: 'GET'; headers: Record<string, string>; signal: AbortSignal },
) => Promise<ProbeFetchResponse>;

export interface ProviderProbeInput {
  provider: LlmProviderId;
  baseUrl: string;
  apiKey?: string;
  timeoutMs?: number;
  retries?: number;
  fetchImpl?: ProbeFetch;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
}

export interface ProviderProbeResult {
  status: ProbeStatus;
  httpStatus: number | null;
  latencyMs: number;
  attempts: number;
  modelsSample: string[];
  detail: string | null;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_RETRIES = 2;
const USER_AGENT = 'MockForge-ConfigProbe/0.1';

type AttemptErrorKind = 'timeout' | 'unreachable' | 'http_status' | 'invalid_body';

class ProbeAttemptError extends Error {
  readonly kind: AttemptErrorKind;
  readonly httpStatus: number | null;

  constructor(kind: AttemptErrorKind, httpStatus: number | null, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ProbeAttemptError';
    this.kind = kind;
    this.httpStatus = httpStatus;
  }
}

function isRetriableAttempt(error: ProbeAttemptError): boolean {
  if (error.kind === 'invalid_body') {
    return false;
  }
  if (error.kind === 'http_status') {
    return error.httpStatus === 429 || (error.httpStatus !== null && error.httpStatus >= 500);
  }
  return true; // timeout | unreachable
}

/** Returns the model ids from an OpenAI-style body, or null when incompatible. */
function extractModelIds(body: unknown): string[] | null {
  if (typeof body !== 'object' || body === null) {
    return null;
  }
  const data = (body as { data?: unknown }).data;
  if (!Array.isArray(data)) {
    return null;
  }
  const ids: string[] = [];
  for (const entry of data) {
    if (typeof entry === 'object' && entry !== null) {
      const id = (entry as { id?: unknown }).id;
      if (typeof id === 'string') {
        ids.push(id);
      }
    }
  }
  return ids;
}

function classifyStatus(httpStatus: number): ProbeStatus {
  if (httpStatus === 401 || httpStatus === 403) {
    return 'auth_failed';
  }
  if (httpStatus === 404) {
    return 'endpoint_not_found';
  }
  if (httpStatus === 429) {
    return 'rate_limited';
  }
  return 'upstream_error';
}

/**
 * Probes {baseUrl}{modelsPath} and classifies compatibility. Retries only
 * transient failures (timeout, unreachable, 429, 5xx) with backoff + jitter.
 */
export async function probeProviderEndpoint(input: ProviderProbeInput): Promise<ProviderProbeResult> {
  const preset = LLM_PROVIDER_PRESETS[input.provider];
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retries = input.retries ?? DEFAULT_RETRIES;
  const fetchImpl: ProbeFetch = input.fetchImpl ?? ((url, init) => globalThis.fetch(url, init));

  const url = `${input.baseUrl.replace(/\/+$/, '')}${preset.modelsPath}`;
  const headers: Record<string, string> = {
    accept: 'application/json',
    'user-agent': USER_AGENT,
  };
  if (input.apiKey !== undefined && preset.authScheme !== 'none') {
    headers.authorization = `Bearer ${input.apiKey}`;
  }

  let attemptCount = 0;
  let lastLatencyMs = 0;

  try {
    const outcome = await executeWithRetry<{ models: string[] }, ProbeAttemptError>(
      async () => {
        attemptCount += 1;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        const startedAt = performance.now();
        try {
          const response = await fetchImpl(url, { method: 'GET', headers, signal: controller.signal });
          lastLatencyMs = Math.round(performance.now() - startedAt);
          if (!response.ok) {
            throw new ProbeAttemptError(
              'http_status',
              response.status,
              `HTTP ${response.status}${response.statusText.length > 0 ? ` ${response.statusText}` : ''}`,
            );
          }
          let body: unknown = null;
          try {
            body = await response.json();
          } catch {
            body = null;
          }
          const models = extractModelIds(body);
          if (models === null) {
            throw new ProbeAttemptError(
              'invalid_body',
              response.status,
              'Endpoint responded 200 but the body is not an OpenAI-compatible model list ({ "data": [...] }).',
            );
          }
          return { models };
        } catch (cause) {
          if (controller.signal.aborted && !(cause instanceof ProbeAttemptError)) {
            throw new ProbeAttemptError('timeout', null, `No response within ${timeoutMs}ms.`);
          }
          if (cause instanceof ProbeAttemptError) {
            throw cause;
          }
          throw new ProbeAttemptError(
            'unreachable',
            null,
            cause instanceof Error ? cause.message : 'Network failure during probe.',
            { cause },
          );
        } finally {
          clearTimeout(timer);
        }
      },
      {
        retries,
        baseDelayMs: input.retryBaseDelayMs ?? 250,
        maxDelayMs: input.retryMaxDelayMs ?? 2_000,
        shouldRetry: isRetriableAttempt,
      },
    );

    return {
      status: 'ok',
      httpStatus: 200,
      latencyMs: lastLatencyMs,
      attempts: outcome.attempts,
      modelsSample: outcome.result.models.slice(0, 5),
      detail: null,
    };
  } catch (cause) {
    const attemptError =
      cause instanceof ProbeAttemptError
        ? cause
        : new ProbeAttemptError('unreachable', null, cause instanceof Error ? cause.message : 'Probe failed.', {
            cause,
          });
    const status: ProbeStatus =
      attemptError.kind === 'timeout'
        ? 'timeout'
        : attemptError.kind === 'unreachable'
          ? 'unreachable'
          : attemptError.kind === 'invalid_body'
            ? 'invalid_response'
            : classifyStatus(attemptError.httpStatus ?? 0);
    return {
      status,
      httpStatus: attemptError.httpStatus,
      latencyMs: lastLatencyMs,
      attempts: Math.max(attemptCount, 1),
      modelsSample: [],
      detail: attemptError.message,
    };
  }
}
