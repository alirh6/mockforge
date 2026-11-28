import { afterEach, describe, expect, it, vi } from 'vitest';
import { streamChat, type ChatStreamEvent } from '../src/lib/sse';

function sseBody(parts: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) {
        controller.enqueue(encoder.encode(part));
      }
      controller.close();
    },
  });
}

const deltaFrame = (text: string): string => `data: ${JSON.stringify({ type: 'delta', text })}\n\n`;

async function collect(init: {
  respond?: () => Response;
  rejectWith?: Error;
  body?: { message?: string };
  signal?: AbortSignal;
}): Promise<ChatStreamEvent[]> {
  const events: ChatStreamEvent[] = [];
  const fetchMock =
    init.rejectWith !== undefined
      ? vi.fn(async () => {
          throw init.rejectWith;
        })
      : vi.fn(async () => init.respond?.() ?? new Response(null, { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
  await streamChat('sess-1', init.body ?? {}, { onEvent: (event) => events.push(event) }, init.signal);
  vi.unstubAllGlobals();
  return events;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('streamChat (client SSE consumer)', () => {
  it('emits typed delta and done events from the SSE stream', async () => {
    const events = await collect({
      respond: () =>
        new Response(
          sseBody([
            deltaFrame('Hello, '),
            ': ping\n\n',
            deltaFrame('candidate.'),
            `data: ${JSON.stringify({
              type: 'done',
              turnIndex: 0,
              usage: { promptTokens: 10, completionTokens: 5 },
              usageEstimated: false,
              model: 'test-model',
              configId: 'cfg-1',
              label: 'Local',
              sessionId: 'sess-1',
            })}\n\n`,
          ]),
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        ),
    });
    expect(events).toEqual([
      { type: 'delta', text: 'Hello, ' },
      { type: 'delta', text: 'candidate.' },
      {
        type: 'done',
        turnIndex: 0,
        usage: { promptTokens: 10, completionTokens: 5 },
        usageEstimated: false,
        model: 'test-model',
        configId: 'cfg-1',
        label: 'Local',
        sessionId: 'sess-1',
      },
    ]);
  });

  it('reassembles frames split across network chunks', async () => {
    const encoder = new TextEncoder();
    const events = await collect({
      respond: () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode('data: {"type":"del'));
              controller.enqueue(encoder.encode('ta","text":"split"}\n\ndata: {"type":"del'));
              controller.enqueue(encoder.encode('ta","text":"again"}\n\n'));
              controller.close();
            },
          }),
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        ),
    });
    expect(events).toEqual([
      { type: 'delta', text: 'split' },
      { type: 'delta', text: 'again' },
    ]);
  });

  it('surfaces server error frames verbatim (code + message)', async () => {
    const events = await collect({
      respond: () =>
        new Response(
          sseBody([`data: ${JSON.stringify({ type: 'error', code: 'UNREACHABLE', message: 'fetch failed' })}\n\n`]),
          { status: 200, headers: { 'content-type': 'text/event-stream' } },
        ),
    });
    expect(events).toEqual([{ type: 'error', code: 'UNREACHABLE', message: 'fetch failed' }]);
  });

  it('maps non-OK responses to error events with the API error contract', async () => {
    const events = await collect({
      respond: () =>
        new Response(JSON.stringify({ statusCode: 409, code: 'CONFLICT', message: 'Session is COMPLETED.' }), { status: 409 }),
    });
    expect(events).toEqual([{ type: 'error', code: 'CONFLICT', message: 'Session is COMPLETED.' }]);
  });

  it('maps network failures to NETWORK error events', async () => {
    const events = await collect({ rejectWith: new TypeError('fetch failed') });
    expect(events).toEqual([{ type: 'error', code: 'NETWORK', message: 'fetch failed' }]);
  });

  it('returns silently when the caller aborts mid-stream', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(
      async (_url: string | URL | Request, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const events: ChatStreamEvent[] = [];
    const collecting = streamChat('sess-1', {}, { onEvent: (event) => events.push(event) }, controller.signal);
    setTimeout(() => controller.abort(), 15);
    await collecting;
    expect(events).toEqual([]);
  });

  it('sends the POST body with message when provided', async () => {
    const fetchMock = vi.fn(async () => new Response(sseBody([]), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await streamChat('sess-9', { message: 'my answer' }, { onEvent: () => undefined });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/api/sessions/sess-9/chat/stream');
    expect(init.method).toBe('POST');
    expect(String(init.body)).toBe('{"message":"my answer"}');
  });
});
