import { describe, expect, it, vi } from 'vitest';
import type { LlmFetch, LlmStreamEvent } from '../src/index';
import { LlmError, OpenAiCompatibleClient, providerSettingsSchema, type ProviderSettings } from '../src/index';

function requireEvent(events: LlmStreamEvent[], index: number): LlmStreamEvent {
  const event = events[index];
  if (event === undefined) {
    throw new Error(`expected an event at index ${index}`);
  }
  return event;
}

function lastEvent(events: LlmStreamEvent[]): LlmStreamEvent {
  return requireEvent(events, events.length - 1);
}

const API_KEY = 'sk-test-secret-abcdef123456';

function settings(overrides: Partial<ProviderSettings> = {}): ProviderSettings {
  return providerSettingsSchema.parse({
    configId: 'cfg_test',
    label: 'Test provider',
    provider: 'openai',
    baseUrl: 'https://llm.test/v1',
    apiKey: API_KEY,
    model: 'test-model',
    temperature: 0.4,
    topP: 0.9,
    maxOutputTokens: 256,
    requestTimeoutMs: 1_000,
    maxRetries: 0,
    maxTokensParam: 'max_tokens',
    includeStreamOptions: false,
    ...overrides,
  });
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function sseResponse(parts: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) {
        controller.enqueue(encoder.encode(part));
      }
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const deltaChunk = (text: string): string =>
  `data: ${JSON.stringify({ model: 'stub-model', choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n`;

const doneChunks = (usage?: { prompt_tokens: number; completion_tokens: number }): string[] => [
  deltaChunk('Hello, '),
  deltaChunk('candidate.'),
  `data: ${JSON.stringify({
    model: 'stub-model',
    choices: [{ delta: {}, finish_reason: 'stop' }],
    ...(usage !== undefined ? { usage } : {}),
  })}\n\n`,
  'data: [DONE]\n\n',
];

const completionPayload = {
  model: 'stub-model',
  choices: [{ message: { role: 'assistant', content: 'Answer body.' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 30, completion_tokens: 7 },
};

const REQUEST = { messages: [{ role: 'user' as const, content: 'Design a rate limiter.' }] };
const noSleep = async (): Promise<void> => undefined;

/** Asserts the promise rejects with an LlmError and returns it. */
async function catchLlmError(promise: Promise<unknown>): Promise<LlmError> {
  try {
    await promise;
    throw new Error('expected the promise to reject with an LlmError');
  } catch (cause) {
    if (cause instanceof LlmError) {
      return cause;
    }
    throw cause;
  }
}

describe('OpenAiCompatibleClient.complete', () => {
  it('returns content, model, finish reason, and provider-reported usage', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, completionPayload));
    const client = new OpenAiCompatibleClient(settings(), { fetchImpl });
    const completion = await client.complete(REQUEST);

    expect(completion.content).toBe('Answer body.');
    expect(completion.model).toBe('stub-model');
    expect(completion.finishReason).toBe('stop');
    expect(completion.usage).toEqual({ promptTokens: 30, completionTokens: 7, estimated: false });
    expect(completion.attempts).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('maps 401 to AUTH_FAILED without retrying', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(401, { error: { message: 'bad key' } }));
    const client = new OpenAiCompatibleClient(settings(), { fetchImpl, sleepImpl: noSleep });
    const error = await catchLlmError(client.complete(REQUEST));
    expect(error.code).toBe('AUTH_FAILED');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('retries 429s and succeeds on a later attempt', async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls < 3) {
        return jsonResponse(429, { error: { message: 'slow down' } });
      }
      return jsonResponse(200, completionPayload);
    });
    const client = new OpenAiCompatibleClient(settings({ maxRetries: 3 }), { fetchImpl, sleepImpl: noSleep });
    const completion = await client.complete(REQUEST);
    expect(completion.attempts).toBe(3);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('exhausts retries on persistent 5xx and reports UPSTREAM_ERROR with attempt count', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(500, { error: { message: 'boom' } }));
    const client = new OpenAiCompatibleClient(settings({ maxRetries: 2 }), { fetchImpl, sleepImpl: noSleep });
    const error = await catchLlmError(client.complete(REQUEST));
    expect(error.code).toBe('UPSTREAM_ERROR');
    expect(error.attempts).toBe(3);
  });

  it('surfaces TIMEOUT when the endpoint misses the configured deadline', async () => {
    const fetchImpl: LlmFetch = (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted by controller')));
      });
    const client = new OpenAiCompatibleClient(settings({ maxRetries: 0 }), { fetchImpl, sleepImpl: noSleep });
    const error = await catchLlmError(client.complete(REQUEST));
    expect(error.code).toBe('TIMEOUT');
  });

  it('sends max_completion_tokens for OpenAI and max_tokens otherwise', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return jsonResponse(200, completionPayload);
    });
    await new OpenAiCompatibleClient(settings({ maxTokensParam: 'max_completion_tokens' }), { fetchImpl }).complete(REQUEST);
    await new OpenAiCompatibleClient(settings({ provider: 'groq', maxTokensParam: 'max_tokens' }), { fetchImpl }).complete(REQUEST);

    expect(bodies[0]?.max_completion_tokens).toBe(256);
    expect(bodies[0]?.max_tokens).toBeUndefined();
    expect(bodies[1]?.max_tokens).toBe(256);
    expect(bodies[1]?.max_completion_tokens).toBeUndefined();
  });

  it('omits the Authorization header for Ollama (authScheme none)', async () => {
    let seenAuth: string | undefined;
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      const headers = init.headers as Record<string, string>;
      seenAuth = headers.authorization;
      return jsonResponse(200, completionPayload);
    });
    await new OpenAiCompatibleClient(settings({ provider: 'ollama', apiKey: undefined }), { fetchImpl }).complete(REQUEST);
    expect(seenAuth).toBeUndefined();
  });

  it('never leaks the API key in error messages', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(500, { error: { message: 'boom' } }));
    const client = new OpenAiCompatibleClient(settings(), { fetchImpl, sleepImpl: noSleep });
    const error = await client.complete(REQUEST).catch((cause: LlmError) => cause);
    expect(JSON.stringify(error)).not.toContain(API_KEY);
  });
});

describe('OpenAiCompatibleClient.stream', () => {
  it('yields deltas then a done event with provider-reported usage', async () => {
    const fetchImpl = vi.fn(async () => sseResponse(doneChunks({ prompt_tokens: 21, completion_tokens: 11 })));
    const client = new OpenAiCompatibleClient(settings({ includeStreamOptions: true }), { fetchImpl });

    const events: LlmStreamEvent[] = [];
    for await (const event of client.stream(REQUEST)) {
      events.push(event);
    }
    expect(events).toHaveLength(3);
    expect(events[0]).toEqual({ type: 'delta', content: 'Hello, ' });
    expect(events[1]).toEqual({ type: 'delta', content: 'candidate.' });
    const done = requireEvent(events, 2);
    expect(done.type).toBe('done');
    if (done.type === 'done') {
      expect(done.usage).toEqual({ promptTokens: 21, completionTokens: 11, estimated: false });
      expect(done.finishReason).toBe('stop');
      expect(done.model).toBe('stub-model');
      expect(done.attempts).toBe(1);
    }
  });

  it('requests stream_options only when the provider supports it', async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return sseResponse(doneChunks());
    });
    const events: LlmStreamEvent[] = [];
    for await (const event of new OpenAiCompatibleClient(settings({ includeStreamOptions: true }), { fetchImpl }).stream(REQUEST)) {
      events.push(event);
    }
    for await (const event of new OpenAiCompatibleClient(settings({ provider: 'ollama', apiKey: undefined, includeStreamOptions: false }), { fetchImpl }).stream(REQUEST)) {
      events.push(event);
    }
    expect(bodies[0]?.stream_options).toEqual({ include_usage: true });
    expect(bodies[1]?.stream_options).toBeUndefined();
  });

  it('falls back to estimated usage when the provider reports none', async () => {
    const fetchImpl = vi.fn(async () => sseResponse(doneChunks()));
    const client = new OpenAiCompatibleClient(settings(), { fetchImpl });
    const events: LlmStreamEvent[] = [];
    for await (const event of client.stream(REQUEST)) {
      events.push(event);
    }
    const done = lastEvent(events);
    if (done.type === 'done') {
      expect(done.usage.estimated).toBe(true);
      expect(done.usage.promptTokens).toBeGreaterThan(0);
      expect(done.usage.completionTokens).toBeGreaterThan(0);
    } else {
      expect.unreachable('expected a done event');
    }
  });

  it('treats a mid-stream provider error chunk after deltas as terminal', async () => {
    const fetchImpl = vi.fn(async () =>
      sseResponse([deltaChunk('partial '), `data: ${JSON.stringify({ error: { message: 'overloaded' } })}\n\n`]),
    );
    const client = new OpenAiCompatibleClient(settings({ maxRetries: 3 }), { fetchImpl, sleepImpl: noSleep });
    const events: LlmStreamEvent[] = [];
    for await (const event of client.stream(REQUEST)) {
      events.push(event);
    }
    expect(events[0]).toEqual({ type: 'delta', content: 'partial ' });
    const last = lastEvent(events);
    expect(last.type).toBe('error');
    if (last.type === 'error') {
      expect(last.error.code).toBe('UPSTREAM_ERROR');
      expect(last.error.message).toContain('overloaded');
    }
    expect(fetchImpl).toHaveBeenCalledTimes(1); // terminal, no retry after deltas
  });

  it('retries transient HTTP failures before any delta is emitted', async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      if (calls === 1) {
        return jsonResponse(503, { error: { message: 'unavailable' } });
      }
      return sseResponse(doneChunks({ prompt_tokens: 5, completion_tokens: 6 }));
    });
    const client = new OpenAiCompatibleClient(settings({ maxRetries: 2 }), { fetchImpl, sleepImpl: noSleep });
    const events: LlmStreamEvent[] = [];
    for await (const event of client.stream(REQUEST)) {
      events.push(event);
    }
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(lastEvent(events).type).toBe('done');
  });

  it('maps HTTP 401 during streaming to a terminal AUTH_FAILED error event', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(401, { error: { message: 'bad key' } }));
    const client = new OpenAiCompatibleClient(settings(), { fetchImpl, sleepImpl: noSleep });
    const events: LlmStreamEvent[] = [];
    for await (const event of client.stream(REQUEST)) {
      events.push(event);
    }
    expect(events).toHaveLength(1);
    const first = requireEvent(events, 0);
    expect(first.type).toBe('error');
    if (first.type === 'error') {
      expect(first.error.code).toBe('AUTH_FAILED');
    }
  });

  it('reports ABORTED when the caller aborts the stream', async () => {
    const controller = new AbortController();
    const fetchImpl: LlmFetch = (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const client = new OpenAiCompatibleClient(settings({ maxRetries: 3 }), { fetchImpl, sleepImpl: noSleep });
    const events: LlmStreamEvent[] = [];
    const collecting = (async () => {
      for await (const event of client.stream(REQUEST, { signal: controller.signal })) {
        events.push(event);
      }
    })();
    setTimeout(() => controller.abort(), 20);
    await collecting;
    expect(events).toHaveLength(1);
    const first = requireEvent(events, 0);
    expect(first.type).toBe('error');
    if (first.type === 'error') {
      expect(first.error.code).toBe('ABORTED');
    }
  });

  it('treats a non-delta message body as a full-content delta (gateway quirk)', async () => {
    const nonDeltaBody =
      'data: ' +
      JSON.stringify({
        model: 'stub-model',
        choices: [{ message: { role: 'assistant', content: 'Full reply.' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 9, completion_tokens: 4 },
      }) +
      '\n\ndata: [DONE]\n\n';
    const fetchImpl = vi.fn(async () => sseResponse([nonDeltaBody]));
    const client = new OpenAiCompatibleClient(settings(), { fetchImpl });
    const events: LlmStreamEvent[] = [];
    for await (const event of client.stream(REQUEST)) {
      events.push(event);
    }
    expect(events[0]).toEqual({ type: 'delta', content: 'Full reply.' });
    const done = lastEvent(events);
    expect(done.type).toBe('done');
    if (done.type === 'done') {
      expect(done.finishReason).toBe('stop');
      expect(done.usage.estimated).toBe(false);
    }
  });

  it('treats a stalled stream with no deltas as a retryable TIMEOUT', async () => {
    // A fresh stalled body per attempt: once a body is canceled the stream is
    // disturbed and cannot be reused for a second Response.
    const fetchImpl = vi.fn(async () =>
      new Response(new ReadableStream<Uint8Array>({ start() {} }), {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      }),
    );
    const client = new OpenAiCompatibleClient(settings({ maxRetries: 1 }), { fetchImpl, sleepImpl: noSleep });
    const events: LlmStreamEvent[] = [];
    for await (const event of client.stream(REQUEST)) {
      events.push(event);
    }
    // attempt 1 stalls -> retried; attempt 2 stalls -> terminal error
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const last = lastEvent(events);
    expect(last.type).toBe('error');
    if (last.type === 'error') {
      expect(last.error.code).toBe('TIMEOUT');
      expect(last.error.attempts).toBe(2);
    }
  });
});
