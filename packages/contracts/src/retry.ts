/**
 * Generic retry policy with exponential backoff and jitter — pure logic, no
 * I/O beyond the injectable sleep. Used by the provider connectivity probe
 * (config) and the LLM orchestration client (llm): one implementation, one
 * behavior.
 */

export interface RetryOptions<TError = unknown> {
  /** Number of retries after the initial attempt (0 = single attempt). */
  retries: number;
  /** Delay before the first retry. Default 250ms. */
  baseDelayMs?: number;
  /** Upper bound on the exponential component. Default 4000ms. */
  maxDelayMs?: number;
  /** Randomized spread around the computed delay, 0..1. Default 0.25. */
  jitterRatio?: number;
  /** Return false to abandon retrying for this error class. Default: always retry. */
  shouldRetry?: (error: TError) => boolean;
  /** Observability hook fired before each sleep. */
  onRetry?: (event: { attempt: number; delayMs: number; error: TError }) => void;
  /** Injectable sleep (tests pass a no-op). */
  sleep?: (ms: number) => Promise<void>;
}

export interface RetryOutcome<T> {
  result: T;
  attempts: number;
}

export interface RetryDelayOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
}

/** Exponential delay for retry `attempt` (1-based), capped and jittered. */
export function computeRetryDelayMs(attempt: number, options: RetryDelayOptions = {}): number {
  const baseDelayMs = options.baseDelayMs ?? 250;
  const maxDelayMs = options.maxDelayMs ?? 4_000;
  const jitterRatio = Math.min(Math.max(options.jitterRatio ?? 0.25, 0), 1);
  const exponential = Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs);
  const spread = 1 - jitterRatio + Math.random() * 2 * jitterRatio;
  return Math.max(0, Math.round(exponential * spread));
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Executes `task` with retries. `attempt` is 1-based. When retries are
 * exhausted (or shouldRetry returns false) the last error propagates.
 */
export async function executeWithRetry<T, TError = unknown>(
  task: (attempt: number) => Promise<T>,
  options: RetryOptions<TError>,
): Promise<RetryOutcome<T>> {
  const sleep = options.sleep ?? defaultSleep;

  let attempt = 0;
  for (;;) {
    attempt += 1;
    try {
      const result = await task(attempt);
      return { result, attempts: attempt };
    } catch (cause) {
      const error = cause as TError;
      const willRetry = attempt <= options.retries && (options.shouldRetry?.(error) ?? true);
      if (!willRetry) {
        throw cause;
      }
      const delayMs = computeRetryDelayMs(attempt, options);
      options.onRetry?.({ attempt, delayMs, error });
      await sleep(delayMs);
    }
  }
}
