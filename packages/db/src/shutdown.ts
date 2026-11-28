import type { PrismaClient } from '@prisma/client';

export interface ShutdownHookOptions {
  signals?: NodeJS.Signals[];
  onDisconnectError?: (cause: unknown) => void;
}

/**
 * Registers idempotent graceful-shutdown handlers that close the Prisma
 * connection pool on process signals. Returns an unregister function.
 */
export function registerShutdownHooks(client: PrismaClient, options: ShutdownHookOptions = {}): () => void {
  const signals = options.signals ?? (['SIGINT', 'SIGTERM', 'beforeExit'] as NodeJS.Signals[]);
  let disconnected = false;

  const handler = (): void => {
    if (disconnected) {
      return;
    }
    disconnected = true;
    client.$disconnect().catch((cause: unknown) => options.onDisconnectError?.(cause));
  };

  for (const signal of signals) {
    process.once(signal, handler);
  }

  return () => {
    for (const signal of signals) {
      process.off(signal, handler);
    }
  };
}
