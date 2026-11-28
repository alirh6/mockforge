import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, resetTestData, type TestHarness } from './helpers';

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

describe('GET /health', () => {
  it('reports ok status with database health', async () => {
    const response = await harness.app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { status: string; db: { journalMode: string; foreignKeysEnabled: boolean } };
    expect(body.status).toBe('ok');
    expect(body.db.journalMode.toLowerCase()).toBe('wal');
    expect(body.db.foreignKeysEnabled).toBe(true);
  });
});

describe('GET /api/topics', () => {
  it('lists the seeded drill library', async () => {
    const response = await harness.app.inject({ method: 'GET', url: '/api/topics' });
    expect(response.statusCode).toBe(200);
    const topics = response.json() as Array<{ slug: string; track: string }>;
    expect(topics).toHaveLength(9);
  });

  it('filters by track and difficulty', async () => {
    const response = await harness.app.inject({
      method: 'GET',
      url: '/api/topics?track=DATABASES&difficulty=STAFF',
    });
    expect(response.statusCode).toBe(200);
    const topics = response.json() as Array<{ slug: string; track: string; difficulty: string }>;
    expect(topics.length).toBeGreaterThan(0);
    for (const topic of topics) {
      expect(topic.track).toBe('DATABASES');
      expect(topic.difficulty).toBe('STAFF');
    }
  });

  it('rejects invalid filters with 400', async () => {
    const response = await harness.app.inject({ method: 'GET', url: '/api/topics?track=QUANT' });
    expect(response.statusCode).toBe(400);
  });

  it('returns a single drill by slug and 404 for unknown slugs', async () => {
    const found = await harness.app.inject({ method: 'GET', url: '/api/topics/db-isolation-anomalies' });
    expect(found.statusCode).toBe(200);
    const topic = found.json() as { slug: string; prompt: string };
    expect(topic.prompt).toContain('READ COMMITTED');

    const missing = await harness.app.inject({ method: 'GET', url: '/api/topics/nope-not-here' });
    expect(missing.statusCode).toBe(404);
  });
});

describe('unknown routes', () => {
  it('returns a structured 404', async () => {
    const response = await harness.app.inject({ method: 'GET', url: '/api/does-not-exist' });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: 'NOT_FOUND' });
  });
});
