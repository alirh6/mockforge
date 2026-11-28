import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import {
  createHarness,
  createSessionViaApi,
  doneChunks,
  parseSseEvents,
  resetTestData,
  sseResponse,
  type TestHarness,
} from './helpers';

let harness: TestHarness;
let prisma: PrismaClient;

beforeAll(async () => {
  harness = await createHarness();
  prisma = harness.prisma;
});

beforeEach(async () => {
  await resetTestData(prisma);
});

afterAll(async () => {
  await harness.app.close();
});

const OK_USAGE = { prompt_tokens: 21, completion_tokens: 11 };

async function countAssistantTurns(sessionId: string): Promise<number> {
  return prisma.turn.count({ where: { sessionId, role: 'ASSISTANT' } });
}

/** Creates a working local provider config (stubbed transport in tests). */
async function createWorkingConfig(label = 'Local test provider'): Promise<string> {
  const response = await harness.app.inject({
    method: 'POST',
    url: '/api/llm-configs',
    payload: { label, provider: 'ollama', model: 'llama3.1:8b' },
  });
  if (response.statusCode !== 201) {
    throw new Error(`config creation failed: ${response.payload}`);
  }
  return (response.json() as { id: string }).id;
}

async function sessionMeta(sessionId: string): Promise<{ tokenUsage?: { promptTokens: number; completionTokens: number; assistantTurns: number } }> {
  const session = await prisma.interviewSession.findUniqueOrThrow({ where: { id: sessionId } });
  return session.sessionMetaJson !== null ? (JSON.parse(session.sessionMetaJson) as never) : {};
}

describe('POST /api/sessions/:id/chat/stream (SSE)', () => {
  it('streams the interviewer opening and persists the assistant turn with token usage', async () => {
    await createWorkingConfig();
    harness.fetchRef.current = async () => sseResponse(doneChunks(OK_USAGE));
    const session = await createSessionViaApi(harness.app);

    const response = await harness.app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/chat/stream`,
      payload: {},
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/event-stream');

    const events = parseSseEvents(response.payload);
    expect(events[0]).toEqual({ type: 'delta', text: 'Let us begin. ' });
    expect(events[1]).toEqual({ type: 'delta', text: 'State your assumptions.' });

    const done = events.find((event) => event.type === 'done');
    expect(done).toMatchObject({
      type: 'done',
      turnIndex: 0,
      usage: { promptTokens: 21, completionTokens: 11 },
      usageEstimated: false,
      sessionId: session.id,
    });

    expect(await countAssistantTurns(session.id)).toBe(1);
    const turn = await prisma.turn.findFirstOrThrow({ where: { sessionId: session.id, role: 'ASSISTANT' } });
    const payload = JSON.parse(turn.payloadJson ?? '{}') as {
      tokenUsage?: { promptTokens: number; completionTokens: number };
      model?: string;
      finishReason?: string;
    };
    expect(payload.tokenUsage).toEqual({ promptTokens: 21, completionTokens: 11 });
    expect(payload.model).toBe('stub-model');
    expect(payload.finishReason).toBe('stop');

    expect(await sessionMeta(session.id)).toEqual({
      tokenUsage: { promptTokens: 21, completionTokens: 11, assistantTurns: 1 },
    });
    const stored = await prisma.interviewSession.findUniqueOrThrow({ where: { id: session.id } });
    expect(stored.status).toBe('IN_PROGRESS');
    expect(stored.startedAt).not.toBeNull();
  });

  it('records user turns and aggregates tokens across multiple exchanges', async () => {
    await createWorkingConfig();
    harness.fetchRef.current = async () => sseResponse(doneChunks(OK_USAGE));
    const session = await createSessionViaApi(harness.app);

    await harness.app.inject({ method: 'POST', url: `/api/sessions/${session.id}/chat/stream`, payload: {} });
    const second = await harness.app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/chat/stream`,
      payload: { message: 'My redirect path uses a Redis cache with 95% hit ratio.' },
    });
    expect(second.statusCode).toBe(200);

    const turns = await prisma.turn.findMany({ where: { sessionId: session.id }, orderBy: { turnIndex: 'asc' } });
    expect(turns.map((turn) => turn.role)).toEqual(['ASSISTANT', 'USER', 'ASSISTANT']);
    expect(turns[1]?.transcript).toContain('Redis cache');
    expect(await sessionMeta(session.id)).toEqual({
      tokenUsage: { promptTokens: 42, completionTokens: 22, assistantTurns: 2 },
    });
  });

  it('fails over to the next configured provider when the default fails', async () => {
    // Default (failing) OpenAI-compatible config, then a working local config.
    // https so the OpenAI preset accepts the endpoint; the stub never dials it.
    const failing = await harness.app.inject({
      method: 'POST',
      url: '/api/llm-configs',
      payload: {
        label: 'Flaky cloud',
        provider: 'openai',
        baseUrl: 'https://fail.local/v1',
        apiKey: 'sk-failover-test-123',
        model: 'gpt-4o-mini',
        maxRetries: 0,
      },
    });
    const good = await harness.app.inject({
      method: 'POST',
      url: '/api/llm-configs',
      payload: { label: 'Local rescue', provider: 'ollama', baseUrl: 'http://rescue.local/v1', model: 'llama3.1:8b', maxRetries: 0 },
    });
    const failingId = (failing.json() as { id: string }).id;
    const goodId = (good.json() as { id: string }).id;
    await harness.app.inject({ method: 'POST', url: `/api/llm-configs/${failingId}/default` });

    harness.fetchRef.current = async (url) => {
      if (url.includes('fail.local')) {
        return new Response(JSON.stringify({ error: { message: 'upstream exploded' } }), { status: 500 });
      }
      return sseResponse(doneChunks(OK_USAGE));
    };

    const session = await createSessionViaApi(harness.app);
    const response = await harness.app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/chat/stream`,
      payload: {},
    });
    expect(response.statusCode).toBe(200);

    const events = parseSseEvents(response.payload);
    const failover = events.find((event) => event.type === 'status');
    expect(failover).toMatchObject({
      type: 'status',
      event: 'failover',
      configId: failingId,
      label: 'Flaky cloud',
      reason: 'UPSTREAM_ERROR',
    });
    expect(events.find((event) => event.type === 'done')).toMatchObject({ configId: goodId, label: 'Local rescue' });
    expect(await countAssistantTurns(session.id)).toBe(1);
    // The failing provider's key never leaks into the SSE payload.
    expect(response.payload).not.toContain('sk-failover-test-123');
  });

  it('emits an SSE error event and persists nothing when every provider fails', async () => {
    await harness.app.inject({
      method: 'POST',
      url: '/api/llm-configs',
      payload: { label: 'Only flaky', provider: 'ollama', baseUrl: 'http://fail.local/v1', model: 'm', maxRetries: 0 },
    });

    harness.fetchRef.current = async () => new Response('{"error":"down"}', { status: 503 });

    const session = await createSessionViaApi(harness.app);
    const response = await harness.app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/chat/stream`,
      payload: {},
    });
    expect(response.statusCode).toBe(200); // SSE already started; failure is an event

    const events = parseSseEvents(response.payload);
    const errorEvent = events.find((event) => event.type === 'error');
    expect(errorEvent).toMatchObject({ type: 'error', code: 'UPSTREAM_ERROR' });
    expect(await countAssistantTurns(session.id)).toBe(0);
    const stored = await prisma.interviewSession.findUniqueOrThrow({ where: { id: session.id } });
    expect(stored.status).toBe('CREATED'); // never opened
  });

  it('emits NO_CANDIDATE_CONFIGS when no provider is configured', async () => {
    harness.fetchRef.current = async () => sseResponse(doneChunks(OK_USAGE));
    const session = await createSessionViaApi(harness.app);
    const response = await harness.app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/chat/stream`,
      payload: {},
    });
    const events = parseSseEvents(response.payload);
    expect(events.find((event) => event.type === 'error')).toMatchObject({ code: 'NO_CANDIDATE_CONFIGS' });
  });

  it('requires a message once the interview has opened', async () => {
    await createWorkingConfig();
    harness.fetchRef.current = async () => sseResponse(doneChunks(OK_USAGE));
    const session = await createSessionViaApi(harness.app);
    await harness.app.inject({ method: 'POST', url: `/api/sessions/${session.id}/chat/stream`, payload: {} });

    const response = await harness.app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/chat/stream`,
      payload: { message: '   ' },
    });
    expect(response.statusCode).toBe(400);
  });

  it('rejects chat on finished sessions with 409', async () => {
    await createWorkingConfig();
    harness.fetchRef.current = async () => sseResponse(doneChunks(OK_USAGE));
    const session = await createSessionViaApi(harness.app);
    await harness.app.inject({ method: 'POST', url: `/api/sessions/${session.id}/finish`, payload: { status: 'ABORTED' } });

    const response = await harness.app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/chat/stream`,
      payload: { message: 'hello?' },
    });
    expect(response.statusCode).toBe(409);
  });

  it('applies the composed system prompt to the upstream request', async () => {
    await createWorkingConfig();
    const captured: { body: Record<string, unknown> | null } = { body: null };
    harness.fetchRef.current = async (_url, init) => {
      captured.body = JSON.parse(String(init.body)) as Record<string, unknown>;
      return sseResponse(doneChunks(OK_USAGE));
    };
    const session = await createSessionViaApi(harness.app, { topicSlug: 'nodejs-memory-leak-forensics' });
    await harness.app.inject({ method: 'POST', url: `/api/sessions/${session.id}/chat/stream`, payload: {} });

    const messages = (captured.body?.messages as Array<{ role: string; content: string }>) ?? [];
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content).toContain('EXACTLY ONE question per message');
    expect(messages[0]?.content).toContain('Track playbook — Language runtime internals');
    expect(messages[0]?.content).toContain('Calibration — STAFF');
    // The authoritative drill brief (systemPromptSeed) is embedded verbatim.
    expect(messages[0]?.content).toContain('heapUsed/RSS divergence');
    expect(messages[0]?.content).toContain('Drill: OOM every 26 hours: Node.js memory-leak forensics beyond heapUsed');
  });
});
