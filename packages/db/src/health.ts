import type { PrismaClient } from '@prisma/client';

export interface DatabaseHealth {
  ok: boolean;
  journalMode: string | null;
  foreignKeysEnabled: boolean | null;
  latencyMs: number;
  error: string | null;
}

/** Lightweight liveness/integrity probe used by tooling and the future /health endpoint. */
export async function getDatabaseHealth(client: PrismaClient): Promise<DatabaseHealth> {
  const startedAt = Date.now();
  try {
    // Prisma's SQLite connector returns integers as BigInt — coerce before comparing.
    const ping = await client.$queryRawUnsafe<Array<{ one: number | bigint }>>('SELECT 1 AS one');
    const journal = await client.$queryRawUnsafe<Array<{ journal_mode: string }>>('PRAGMA journal_mode;');
    const foreignKeys = await client.$queryRawUnsafe<Array<{ foreign_keys: number | bigint }>>('PRAGMA foreign_keys;');
    return {
      ok: ping.length === 1 && Number(ping[0]?.one ?? 0) === 1,
      journalMode: journal[0]?.journal_mode ?? null,
      foreignKeysEnabled: Number(foreignKeys[0]?.foreign_keys ?? 0) === 1,
      latencyMs: Date.now() - startedAt,
      error: null,
    };
  } catch (cause) {
    return {
      ok: false,
      journalMode: null,
      foreignKeysEnabled: null,
      latencyMs: Date.now() - startedAt,
      error: cause instanceof Error ? cause.message : String(cause),
    };
  }
}
