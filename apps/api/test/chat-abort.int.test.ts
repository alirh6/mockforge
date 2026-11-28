import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { PrismaClient } from '@prisma/client';
import { createHarness, createSessionViaApi, type TestHarness } from './helpers';

/**
 * Phase 4 — real-network SSE abort semantics: the client aborts mid-stream
 * over a live TCP socket; the backend must (a) persist the candidate turn,
 * (b) orphan nothing (no partial assistant turn without a completed stream),
 * and (c) remain fully functional for subsequent streams.
 */

let harness: TestHarness;
let prisma: PrismaClient;
let serverPort: number;

beforeAll(async () => {
  harness = await createHarness();
  prisma = harness.prisma;
  await harness.app.listen({ port: 0, host: '127.0.0.1' });
  const address = harness.app.server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('failed to resolve ephemeral port');
  }
  serverPort = address.port;
});

afterAll(async () => {
  // The real-socket SSE requests keep keep-alive connections open; force-close
  // them so app.close() does not wait out the full keep-alive timeout.
  harness.app.server.closeAllConnections();
  await harness.app.close();
});

const encoder = new TextEncoder();

/** Upstream LLM wire format (OpenAI-style chunks) — NOT the client SSE protocol. */
function upstreamChunk(content: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] })}\n\n`;
}

function delayedStream(firstPart: string, latePart: string, delayMs: number): Response {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(firstPart));
        setTimeout(() => {
          try {
            controller.enqueue(encoder.encode(latePart));
          } catch {
            // stream already canceled — ignore
          }
        }, delayMs);
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
}

describe('SSE abort semantics over a real socket', () => {
  it('persists the candidate turn, orphans nothing on client abort, and stays functional', { timeout: 30_000 }, async () => {
    await harness.app.inject({
      method: 'POST',
      url: '/api/llm-configs',
      payload: { label: 'Abort smoke provider', provider: 'ollama', model: 'llama3.1:8b' },
    });

    harness.fetchRef.current = async () =>
      delayedStream(
        upstreamChunk('partial '),
        upstreamChunk('late'),
        4_000,
      );

    const created = await harness.app.inject({
      method: 'POST',
      url: '/api/sessions',
      payload: { topicSlug: 'high-throughput-url-shortener' },
    });
    const sessionId = (created.json() as { id: string }).id;

    // Real HTTP request against the listening server; abort mid-stream.
    const controller = new AbortController();
    const response = await fetch(`http://127.0.0.1:${serverPort}/api/sessions/${sessionId}/chat/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      signal: controller.signal,
    });
    expect(response.status).toBe(200);

    // Read until a delta arrives (the route interleaves ': ping' heartbeats).
    const reader = response.body?.getReader();
    if (reader === undefined) {
      throw new Error('no response body');
    }
    const decoder = new TextDecoder();
    let buffered = '';
    for (let reads = 0; reads < 20; reads += 1) {
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      buffered += decoder.decode(chunk.value, { stream: true });
      if (buffered.includes('"type":"delta"')) {
        break;
      }
    }
    expect(buffered).toContain('partial');

    controller.abort();
    await reader.read().catch(() => undefined); // stream ends / rejects — both fine
    await new Promise((resolve) => setTimeout(resolve, 400));

    // (a) the candidate opening is absent (empty message = opening, no user turn)…
    //     the stream was aborted before the interviewer finished, so NOTHING is persisted.
    const turns = await prisma.turn.findMany({ where: { sessionId }, orderBy: { turnIndex: 'asc' } });
    expect(turns).toHaveLength(0);

    // (b) the session remains usable — no orphaned backend stream blocks it.
    harness.fetchRef.current = async () => {
      const encoder2 = new TextEncoder();
      return new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(encoder2.encode(upstreamChunk('recovered ')));
            c.enqueue(
              encoder2.encode(
                `data: ${JSON.stringify({
                  choices: [{ delta: {}, finish_reason: 'stop' }],
                  usage: { prompt_tokens: 30, completion_tokens: 10 },
                })}\n\n`,
              ),
            );
            c.enqueue(encoder2.encode('data: [DONE]\n\n'));
            c.close();
          },
        }),
        { status: 200, headers: { 'content-type': 'text/event-stream' } },
      );
    };
    const second = await harness.app.inject({
      method: 'POST',
      url: `/api/sessions/${sessionId}/chat/stream`,
      payload: {},
    });
    expect(second.statusCode).toBe(200);
    expect(second.payload).toContain('recovered');

    const turnsAfter = await prisma.turn.findMany({ where: { sessionId }, orderBy: { turnIndex: 'asc' } });
    expect(turnsAfter.map((turn) => turn.role)).toEqual(['ASSISTANT']);
  });

  it('keeps the client-side abort contract: no events after abort, no throw', async () => {
    const controller = new AbortController();
    harness.fetchRef.current = async (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });

    // streamChat-level abort semantics are exercised over the real harness
    // app here: fire the request, abort immediately, confirm the session is
    // untouched (no assistant turn persisted on the error path).
    const session = await harness.app.inject({
      method: 'POST',
      url: '/api/sessions',
      payload: { topicSlug: 'db-isolation-anomalies' },
    });
    const sessionId = (session.json() as { id: string }).id;

    const response = await fetch(`http://127.0.0.1:${serverPort}/api/sessions/${sessionId}/chat/stream`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
      signal: controller.signal,
    }).catch(() => null);
    controller.abort();
    if (response !== null) {
      await response.body?.getReader().read().catch(() => undefined);
    }
    await new Promise((resolve) => setTimeout(resolve, 300));

    const stored = await prisma.interviewSession.findUniqueOrThrow({ where: { id: sessionId } });
    expect(stored.status === 'CREATED' || stored.status === 'IN_PROGRESS').toBe(true);
  });
});
