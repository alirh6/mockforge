import type { FastifyInstance } from 'fastify';
import { getDatabaseHealth } from '@mockforge/db';
import type { PrismaClient } from '@prisma/client';

export interface HealthRouteDeps {
  prisma: PrismaClient;
  /** Returns true when the server is in the shutdown sequence (readyz → 503). */
  isShuttingDown: () => boolean;
}

/** Migration status check: all committed migrations must be applied (none pending or rolled back). */
async function areMigrationsApplied(prisma: PrismaClient): Promise<boolean> {
  try {
    const rows = await prisma.$queryRawUnsafe<Array<{ finished_at: string | null; rolled_back_at: string | null }>>(
      'SELECT finished_at, rolled_back_at FROM "_prisma_migrations"',
    );
    if (rows.length === 0) {
      return false; // no migrations recorded — the entrypoint should have applied them
    }
    return rows.every((row) => row.finished_at !== null && row.rolled_back_at === null);
  } catch {
    return false;
  }
}

export async function registerHealthRoutes(app: FastifyInstance, deps: HealthRouteDeps): Promise<void> {
  const startedAt = Date.now();

  // Liveness: minimal check — the process is running and can serve responses.
  // No DB access: if the DB is temporarily down, the process is still alive
  // and can recover. Docker/Kubernetes uses this to decide whether to restart.
  app.get('/healthz', async () => ({ status: 'ok' }));

  // Readiness: full check — DB connectivity, migration status, shutdown state.
  // Returns 503 when the service should not receive traffic (DB down, or
  // shutting down and draining connections).
  app.get('/readyz', async (_request, reply) => {
    if (deps.isShuttingDown()) {
      return reply.code(503).send({
        status: 'shutting_down',
        checks: { database: null, migrations: null },
        detail: 'Server is shutting down; no longer accepting traffic.',
      });
    }
    const db = await getDatabaseHealth(deps.prisma);
    const migrations = db.ok ? await areMigrationsApplied(deps.prisma) : false;
    if (!db.ok || !migrations) {
      return reply.code(503).send({
        status: 'unavailable',
        checks: { database: db.ok, migrations, journalMode: db.journalMode, foreignKeys: db.foreignKeysEnabled },
        detail: db.error ?? (migrations ? null : 'Migrations are pending or rolled back.'),
      });
    }
    return reply.code(200).send({
      status: 'ready',
      checks: { database: true, migrations: true, journalMode: db.journalMode, foreignKeys: db.foreignKeysEnabled },
      uptimeMs: Date.now() - startedAt,
    });
  });

  // Legacy /health endpoint (backward compatibility): general-purpose health
  // check with DB diagnostics. Kept for the existing dashboard health badge.
  app.get('/health', async () => {
    const db = await getDatabaseHealth(deps.prisma);
    return {
      status: db.ok ? 'ok' : 'degraded',
      uptimeMs: Date.now() - startedAt,
      db,
    };
  });
}
