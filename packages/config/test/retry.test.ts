import { describe, expect, it, vi } from 'vitest';
import { executeWithRetry } from '../src/index';

class BoomError extends Error {
  constructor(readonly attempt: number) {
    super(`boom on attempt ${attempt}`);
  }
}

const noSleep = async (): Promise<void> => undefined;

describe('executeWithRetry', () => {
  it('returns on first success without sleeping', async () => {
    const task = vi.fn(async () => 'ok');
    const outcome = await executeWithRetry(task, { retries: 3, sleep: noSleep });
    expect(outcome).toEqual({ result: 'ok', attempts: 1 });
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('retries transient failures and reports attempt counts', async () => {
    let calls = 0;
    const outcome = await executeWithRetry(
      async (attempt) => {
        calls += 1;
        if (attempt < 3) {
          throw new BoomError(attempt);
        }
        return 'recovered';
      },
      { retries: 5, sleep: noSleep },
    );
    expect(outcome.result).toBe('recovered');
    expect(outcome.attempts).toBe(3);
    expect(calls).toBe(3);
  });

  it('propagates the last error when retries are exhausted', async () => {
    const task = vi.fn(async (attempt: number) => {
      throw new BoomError(attempt);
    });
    await expect(executeWithRetry(task, { retries: 2, sleep: noSleep })).rejects.toThrowError(BoomError);
    expect(task).toHaveBeenCalledTimes(3); // initial + 2 retries
  });

  it('honors shouldRetry=false by failing immediately', async () => {
    const task = vi.fn(async () => {
      throw new BoomError(1);
    });
    await expect(
      executeWithRetry(task, { retries: 5, sleep: noSleep, shouldRetry: () => false }),
    ).rejects.toThrowError(BoomError);
    expect(task).toHaveBeenCalledTimes(1);
  });

  it('computes exponential delays with zero jitter', async () => {
    const delays: number[] = [];
    let calls = 0;
    await executeWithRetry(
      async () => {
        calls += 1;
        if (calls <= 3) {
          throw new BoomError(calls);
        }
        return 'done';
      },
      {
        retries: 5,
        baseDelayMs: 100,
        maxDelayMs: 10_000,
        jitterRatio: 0,
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
    );
    expect(delays).toEqual([100, 200, 400]);
  });

  it('caps the exponential component at maxDelayMs', async () => {
    const delays: number[] = [];
    let calls = 0;
    await executeWithRetry(
      async () => {
        calls += 1;
        if (calls <= 6) {
          throw new BoomError(calls);
        }
        return 'done';
      },
      {
        retries: 10,
        baseDelayMs: 100,
        maxDelayMs: 300,
        jitterRatio: 0,
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
    );
    expect(delays).toEqual([100, 200, 300, 300, 300, 300]);
  });

  it('fires onRetry with attempt, delay, and error', async () => {
    const events: Array<{ attempt: number; delayMs: number; error: BoomError }> = [];
    await executeWithRetry(
      async (attempt) => {
        if (attempt === 1) {
          throw new BoomError(attempt);
        }
        return 'ok';
      },
      {
        retries: 2,
        baseDelayMs: 50,
        jitterRatio: 0,
        sleep: noSleep,
        onRetry: (event) => {
          events.push({ attempt: event.attempt, delayMs: event.delayMs, error: event.error as BoomError });
        },
      },
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.attempt).toBe(1);
    expect(events[0]?.delayMs).toBe(50);
    expect(events[0]?.error).toBeInstanceOf(BoomError);
  });
});
