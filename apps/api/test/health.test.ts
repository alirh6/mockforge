import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createHarness, type TestHarness } from './helpers';

let harness: TestHarness;
let prisma: PrismaClient;

beforeAll(async () => {
  harness = await createHarness();
  prisma = harness.prisma;
});

afterEach(async () => {
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await harness.app.close();
});

describe('GET /healthz (liveness)', () => {
  it('returns 200 with status ok — no DB access required', async () => {
    // Liveness must not depend on the database: even if the DB is down,
    // the process is alive and can recover.
    const response = await harness.app.inject({ method: 'GET', url: '/healthz' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('still returns 200 when the database connection is severed', async () => {
    await prisma.$disconnect();
    const response = await harness.app.inject({ method: 'GET', url: '/healthz' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'ok' });
    // Prisma auto-reconnects on the next query
    await prisma.$connect();
  });
});

describe('GET /readyz (readiness)', () => {
  it('returns 200 with database + migration checks when ready', async () => {
    const response = await harness.app.inject({ method: 'GET', url: '/readyz' });
    expect(response.statusCode).toBe(200);
    const body = response.json() as {
      status: string;
      checks: { database: boolean; migrations: boolean; journalMode: string | null; foreignKeys: boolean | null };
    };
    expect(body.status).toBe('ready');
    expect(body.checks.database).toBe(true);
    expect(body.checks.migrations).toBe(true);
    expect(body.checks.journalMode?.toLowerCase()).toBe('wal');
    expect(body.checks.foreignKeys).toBe(true);
  });

  it('returns 503 when the database is unreachable', async () => {
    // Force a Prisma failure by stubbing the raw query to throw
    vi.spyOn(prisma, '$queryRawUnsafe').mockRejectedValue(new Error('SQLite is down'));
    const response = await harness.app.inject({ method: 'GET', url: '/readyz' });
    expect(response.statusCode).toBe(503);
    const body = response.json() as { status: string; checks: { database: boolean; migrations: boolean } };
    expect(body.status).toBe('unavailable');
    expect(body.checks.database).toBe(false);
    vi.restoreAllMocks();
  });

  it('returns 503 with status shutting_down when the server is draining', async () => {
    // The isShuttingDown flag is injected at build time; simulate by
    // building a second app instance with a mock that returns true.
    const { buildApp } = await import('../src/app');
    const { prepareTestClient } = await import('@mockforge/db/testing');
    const freshPrisma = await prepareTestClient();
    const shutdownApp = await buildApp({
      prisma: freshPrisma,
      secrets: harness.secrets,
      logger: false,
      isShuttingDown: () => true,
    });
    const response = await shutdownApp.inject({ method: 'GET', url: '/readyz' });
    expect(response.statusCode).toBe(503);
    const body = response.json() as { status: string; detail: string };
    expect(body.status).toBe('shutting_down');
    expect(body.detail).toContain('shutting down');
    await shutdownApp.close();
  });

  it('returns 503 when migrations are pending or rolled back', async () => {
    vi.spyOn(prisma, '$queryRawUnsafe').mockImplementation(((query: string) => {
      if (query.includes('_prisma_migrations')) {
        return Promise.resolve([
          { finished_at: null, rolled_back_at: null }, // migration still running
        ]);
      }
      return Promise.resolve([{ one: 1 }]);
    }) as never);
    const response = await harness.app.inject({ method: 'GET', url: '/readyz' });
    expect(response.statusCode).toBe(503);
    const body = response.json() as { checks: { migrations: boolean } };
    expect(body.checks.migrations).toBe(false);
  });
});
