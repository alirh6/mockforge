import { PrismaClient } from '@prisma/client';

export const DEFAULT_DATABASE_URL = 'file:./dev.db';

export interface CreatePrismaClientOptions {
  /** Overrides DATABASE_URL; relative SQLite paths resolve against the schema directory. */
  datasourceUrl?: string;
  log?: Array<'query' | 'info' | 'warn' | 'error'>;
}

/**
 * SQLite pragmas other than journal_mode are per-connection. To make
 * `configureSqlitePragmas` authoritative, the pool is pinned to a single
 * connection (SQLite serializes writers anyway; WAL keeps readers fast).
 * Explicit connection_limit values in the URL are respected.
 */
function withSqliteSingleConnection(datasourceUrl: string): string {
  if (!datasourceUrl.startsWith('file:')) {
    return datasourceUrl;
  }
  if (/(?:^|[?&])connection_limit=/.test(datasourceUrl)) {
    return datasourceUrl;
  }
  return datasourceUrl.includes('?')
    ? `${datasourceUrl}&connection_limit=1`
    : `${datasourceUrl}?connection_limit=1`;
}

/**
 * Creates a Prisma client with deterministic URL resolution: explicit option
 * > DATABASE_URL > the packaged default. Relative SQLite paths always resolve
 * against packages/db/prisma/, independent of process CWD.
 */
export function createPrismaClient(options: CreatePrismaClientOptions = {}): PrismaClient {
  const datasourceUrl = withSqliteSingleConnection(
    options.datasourceUrl ?? process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL,
  );
  return new PrismaClient({
    datasourceUrl,
    ...(options.log !== undefined ? { log: options.log } : {}),
  });
}

/**
 * Applies SQLite pragmas at startup. journal_mode=WAL persists in the
 * database file; foreign_keys/busy_timeout are per-connection and reliable
 * here because the pool is pinned to a single connection (see
 * withSqliteSingleConnection).
 */
export async function configureSqlitePragmas(client: PrismaClient): Promise<void> {
  await client.$queryRawUnsafe('PRAGMA journal_mode = WAL;');
  await client.$queryRawUnsafe('PRAGMA foreign_keys = ON;');
  await client.$queryRawUnsafe('PRAGMA busy_timeout = 5000;');
  await client.$queryRawUnsafe('PRAGMA synchronous = NORMAL;');
}
