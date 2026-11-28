import { Prisma } from '@prisma/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { configureSqlitePragmas, createPrismaClient, getDatabaseHealth } from '../src/index';
import { cleanDatabase, prepareTestClient, TEST_DATABASE_URL } from '../src/testing';

/**
 * Focused verification that foreign keys are enforced on every connection
 * the application creates. Prisma's SQLite engine enables FK enforcement by
 * default per connection; configureSqlitePragmas re-issues the pragma as
 * defense-in-depth and getDatabaseHealth asserts it. The behavioral
 * assertions here (P2003 on violation, cascade on delete) prove enforcement
 * regardless of which mechanism enabled it.
 *
 * Two independent PrismaClient instances are two independent engine
 * connections — the same boundary another process would see.
 */

let prisma: Awaited<ReturnType<typeof prepareTestClient>>;

beforeAll(async () => {
  prisma = await prepareTestClient();
});

beforeEach(async () => {
  await cleanDatabase(prisma);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('per-connection foreign-key enforcement', () => {
  it('reports FK ON + WAL on a freshly created client and raises P2003 on violation', async () => {
    const fresh = createPrismaClient({ datasourceUrl: TEST_DATABASE_URL });
    try {
      await configureSqlitePragmas(fresh);
      const health = await getDatabaseHealth(fresh);
      expect(health.ok).toBe(true);
      expect(health.foreignKeysEnabled).toBe(true);
      expect(health.journalMode?.toLowerCase()).toBe('wal');

      await expect(
        fresh.turn.create({ data: { sessionId: 'fk-no-such-session', turnIndex: 0, role: 'USER' } }),
      ).rejects.toMatchObject({ code: 'P2003' } satisfies Partial<Prisma.PrismaClientKnownRequestError>);
    } finally {
      await fresh.$disconnect();
    }
  });

  it('enforces FKs and cascades on an independent second connection to the same database', async () => {
    const second = createPrismaClient({ datasourceUrl: TEST_DATABASE_URL });
    try {
      await configureSqlitePragmas(second);
      const health = await getDatabaseHealth(second);
      expect(health.foreignKeysEnabled).toBe(true);

      const prefs = await prisma.userPreferences.create({ data: { id: 'fk_second_conn' } });

      // Violation written through the second connection is rejected there too.
      await expect(
        second.llmConfig.create({
          data: {
            preferencesId: 'fk-no-such-owner',
            label: 'SecondConn',
            provider: 'ollama',
            baseUrl: 'http://localhost:11434/v1',
            model: 'llama3.1:8b',
          },
        }),
      ).rejects.toMatchObject({ code: 'P2003' } satisfies Partial<Prisma.PrismaClientKnownRequestError>);

      // A valid write through the second connection works...
      const config = await second.llmConfig.create({
        data: {
          preferencesId: prefs.id,
          label: 'SecondConn',
          provider: 'ollama',
          baseUrl: 'http://localhost:11434/v1',
          model: 'llama3.1:8b',
        },
      });
      expect(config.preferencesId).toBe(prefs.id);

      // ...and cascade semantics hold across connections.
      await prisma.userPreferences.delete({ where: { id: 'fk_second_conn' } });
      expect(await second.llmConfig.count({ where: { id: config.id } })).toBe(0);
    } finally {
      await second.$disconnect();
    }
  });
});
