import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, createSessionViaApi, resetTestData, type TestHarness } from './helpers';

let harness: TestHarness;

beforeAll(async () => {
  harness = await createHarness();
});

beforeEach(async () => {
  await resetTestData(harness.prisma);
});

afterAll(async () => {
  await harness.app.close();
});

describe('POST /api/sessions', () => {
  it('creates a session from a topic slug with an immutable prompt snapshot', async () => {
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/sessions',
      payload: { topicSlug: 'high-throughput-url-shortener' },
    });
    expect(response.statusCode).toBe(201);
    const view = response.json() as {
      id: string;
      status: string;
      track: string;
      difficulty: string;
      scenarioPrompt: string;
      topic: { slug: string } | null;
      plannedTurns: number;
      turns: unknown[];
      meta: Record<string, never>;
    };
    expect(view.status).toBe('CREATED');
    expect(view.track).toBe('SYSTEM_DESIGN');
    expect(view.difficulty).toBe('SENIOR');
    expect(view.topic?.slug).toBe('high-throughput-url-shortener');
    expect(view.scenarioPrompt).toContain('20,000 redirect requests/second');
    expect(view.plannedTurns).toBe(8);
    expect(view.turns).toHaveLength(0);
    expect(view.meta).toEqual({});
  });

  it('allows difficulty overrides on topic-based sessions', async () => {
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/sessions',
      payload: { topicSlug: 'db-isolation-anomalies', difficulty: 'STAFF' },
    });
    const view = response.json() as { difficulty: string; track: string };
    expect(view.difficulty).toBe('STAFF');
    expect(view.track).toBe('DATABASES');
  });

  it('404s for unknown slugs', async () => {
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/sessions',
      payload: { topicSlug: 'not-a-real-drill' },
    });
    expect(response.statusCode).toBe(404);
  });

  it('requires track+difficulty+scenarioPrompt for custom drills', async () => {
    const missing = await harness.app.inject({ method: 'POST', url: '/api/sessions', payload: {} });
    expect(missing.statusCode).toBe(400);

    const invalid = await harness.app.inject({
      method: 'POST',
      url: '/api/sessions',
      payload: { scenarioPrompt: 'Design a queue.' },
    });
    expect(invalid.statusCode).toBe(400);

    const ok = await harness.app.inject({
      method: 'POST',
      url: '/api/sessions',
      payload: { scenarioPrompt: 'Design a queue.', track: 'SYSTEM_DESIGN', difficulty: 'MID' },
    });
    expect(ok.statusCode).toBe(201);
    const view = ok.json() as { topic: string | null };
    expect(view.topic).toBeNull();
  });
});

describe('session lifecycle routes', () => {
  it('lists sessions with turn counts', async () => {
    await createSessionViaApi(harness.app);
    const response = await harness.app.inject({ method: 'GET', url: '/api/sessions' });
    expect(response.statusCode).toBe(200);
    const sessions = response.json() as Array<{ turnCount: number }>;
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.turnCount).toBe(0);
  });

  it('appends user turns and flips the session to IN_PROGRESS', async () => {
    const session = await createSessionViaApi(harness.app);

    const turn = await harness.app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/turns`,
      payload: { message: 'Here is my capacity estimate...' },
    });
    expect(turn.statusCode).toBe(201);
    const turnView = turn.json() as { turnIndex: number; role: string; transcript: string };
    expect(turnView.turnIndex).toBe(0);
    expect(turnView.role).toBe('USER');

    const detail = await harness.app.inject({ method: 'GET', url: `/api/sessions/${session.id}` });
    const view = detail.json() as { status: string; startedAt: string | null; turns: Array<{ turnIndex: number }> };
    expect(view.status).toBe('IN_PROGRESS');
    expect(view.startedAt).not.toBeNull();
    expect(view.turns).toHaveLength(1);
  });

  it('finishes a session and refuses further lifecycle changes', async () => {
    const session = await createSessionViaApi(harness.app);

    const invalid = await harness.app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/finish`,
      payload: { status: 'PAUSED_ANYWAY' },
    });
    expect(invalid.statusCode).toBe(400);

    const finished = await harness.app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/finish`,
      payload: { status: 'COMPLETED' },
    });
    expect(finished.statusCode).toBe(200);
    const view = finished.json() as { status: string; completedAt: string | null; durationMs: number | null };
    expect(view.status).toBe('COMPLETED');
    expect(view.completedAt).not.toBeNull();

    const again = await harness.app.inject({
      method: 'POST',
      url: `/api/sessions/${session.id}/finish`,
      payload: { status: 'ABORTED' },
    });
    expect(again.statusCode).toBe(409);
  });

  it('404s for unknown session ids', async () => {
    const response = await harness.app.inject({ method: 'GET', url: '/api/sessions/nope' });
    expect(response.statusCode).toBe(404);
  });
});
