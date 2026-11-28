/**
 * Server-Sent Events parser for `text/event-stream` response bodies.
 * Handles: CRLF and LF boundaries, comments (heartbeat lines starting with
 * `:`), multiple `data:` lines per event (joined with \n per the SSE spec),
 * and byte chunks that split events across reads. Yields raw data payloads
 * (`[DONE]` passthrough is the caller's concern).
 */

export class SseStallError extends Error {
  readonly idleTimeoutMs: number;

  constructor(idleTimeoutMs: number) {
    super(`No SSE data received within ${idleTimeoutMs}ms`);
    this.name = 'SseStallError';
    this.idleTimeoutMs = idleTimeoutMs;
  }
}

export class SseAbortedError extends Error {
  constructor() {
    super('SSE stream aborted by caller');
    this.name = 'SseAbortedError';
  }
}

export interface ParseSseStreamOptions {
  /** Abort with SseStallError when no bytes arrive within this window. */
  idleTimeoutMs?: number;
  /** Caller-driven abort (client disconnect, shutdown). */
  signal?: AbortSignal;
}

interface Boundary {
  index: number;
  length: number;
}

function nextBoundary(buffer: string): Boundary | null {
  const lf = buffer.indexOf('\n\n');
  const crlf = buffer.indexOf('\r\n\r\n');
  if (crlf !== -1 && (lf === -1 || crlf < lf)) {
    return { index: crlf, length: 4 };
  }
  if (lf !== -1) {
    return { index: lf, length: 2 };
  }
  return null;
}

function extractData(block: string): string | null {
  const dataLines: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).replace(/^ /, ''));
    }
    // `event:`, `id:`, `retry:` and comment lines (`: ping`) are ignored —
    // MockForge transports structured JSON inside `data` payloads only.
  }
  if (dataLines.length === 0) {
    return null;
  }
  return dataLines.join('\n');
}

interface StreamReadResult {
  done: boolean;
  value?: Uint8Array;
}

export async function* parseSseStream(
  body: ReadableStream<Uint8Array>,
  options: ParseSseStreamOptions = {},
): AsyncGenerator<string, void, undefined> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const readWithIdleTimeout = async (): Promise<StreamReadResult> => {
    const read: Promise<StreamReadResult> = reader.read();
    const racers: Array<Promise<StreamReadResult>> = [read];
    const timers: Array<NodeJS.Timeout> = [];
    const disposers: Array<() => void> = [];

    // IMPORTANT: reject() must run BEFORE reader.cancel() — cancel resolves
    // the pending read with { done: true }, which would otherwise win the
    // race and silently swallow the stall/abort error.
    if (options.idleTimeoutMs !== undefined) {
      const idleTimeoutMs = options.idleTimeoutMs;
      racers.push(
        new Promise<StreamReadResult>((_, reject) => {
          timers.push(
            setTimeout(() => {
              reject(new SseStallError(idleTimeoutMs));
              void reader.cancel().catch(() => {});
            }, idleTimeoutMs),
          );
        }),
      );
    }

    const signal = options.signal;
    if (signal !== undefined) {
      if (signal.aborted) {
        void reader.cancel().catch(() => {});
        throw new SseAbortedError();
      }
      racers.push(
        new Promise<StreamReadResult>((_, reject) => {
          const onAbort = (): void => {
            reject(new SseAbortedError());
            void reader.cancel().catch(() => {});
          };
          signal.addEventListener('abort', onAbort, { once: true });
          disposers.push(() => signal.removeEventListener('abort', onAbort));
        }),
      );
    }

    try {
      return await Promise.race(racers);
    } finally {
      for (const timer of timers) {
        clearTimeout(timer);
      }
      for (const dispose of disposers) {
        dispose();
      }
    }
  };

  try {
    for (;;) {
      if (options.signal?.aborted) {
        void reader.cancel().catch(() => {});
        throw new SseAbortedError();
      }
      const { done, value } = await readWithIdleTimeout();
      if (done) {
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      for (let boundary = nextBoundary(buffer); boundary !== null; boundary = nextBoundary(buffer)) {
        const block = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary.length);
        const data = extractData(block);
        if (data !== null) {
          yield data;
        }
      }
    }
    buffer += decoder.decode();
    if (buffer.length > 0) {
      const data = extractData(buffer);
      if (data !== null) {
        yield data;
      }
    }
  } finally {
    reader.releaseLock();
  }
}
