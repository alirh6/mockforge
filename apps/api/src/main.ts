import 'dotenv/config';
import { loadApiEnv } from './env';
import { buildApp } from './app';
import { configureSqlitePragmas, createPrismaClient, registerShutdownHooks } from '@mockforge/db';
import { resolveMasterKey } from '@mockforge/crypto';
import { SecretBox } from '@mockforge/crypto';

async function main(): Promise<void> {
  const env = loadApiEnv();
  const prisma = createPrismaClient({ log: ['warn', 'error'] });
  await configureSqlitePragmas(prisma);

  const master = resolveMasterKey({
    envValue: env.app.MOCKFORGE_MASTER_KEY,
    keyFile: env.app.MOCKFORGE_MASTER_KEY_FILE,
  });
  const secrets = new SecretBox(master.key);

  let shuttingDown = false;

  const app = await buildApp({
    prisma,
    secrets,
    logger: { level: env.app.LOG_LEVEL },
    isShuttingDown: () => shuttingDown,
  });

  const server = await app.listen({ port: env.server.PORT, host: env.server.HOST });
  app.log.info(`MockForge API listening on ${server}`);

  // Graceful shutdown: three-phase, deterministic.
  // Phase 1: app.close() stops accepting new connections; hijacked SSE streams
  //          and in-flight requests are NOT tracked by Fastify and continue.
  // Phase 2: After the SSE grace period, force-close remaining connections.
  // Phase 3: Deterministic exit timeout prevents indefinite hangs.
  const shutdown = (signal: string): void => {
    if (shuttingDown) return; // idempotent — second signal is a no-op
    shuttingDown = true;
    app.log.info(`${signal} received; shutting down`);

    const closePromise = app.close().catch((cause) => {
      app.log.error({ cause }, 'error during Fastify close');
    });

    // Phase 2: After the SSE grace period, force-close remaining keep-alive
    // and hijacked connections (SSE streams that haven't finished).
    const forceCloseTimer = setTimeout(() => {
      app.log.info('grace period expired; closing remaining connections');
      app.server.closeAllConnections();
    }, 8_000);

    // Phase 3: Deterministic exit timer.
    const exitTimer = setTimeout(() => {
      app.log.error('shutdown timeout exceeded; forcing exit');
      process.exit(1);
    }, 12_000);

    void closePromise.then(() => {
      clearTimeout(forceCloseTimer);
      clearTimeout(exitTimer);
      app.log.info('shutdown complete');
      process.exit(0);
    });
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

main()
  .then(() => undefined)
  .catch((cause: unknown) => {
    console.error('[mockforge] API failed to start:', cause instanceof Error ? cause.message : cause);
    process.exitCode = 1;
  });
