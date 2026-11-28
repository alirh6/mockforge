import { PrismaClient } from '@prisma/client';
import { configureSqlitePragmas } from './client';

/**
 * Test-support utilities. The shared integration database lives at
 * packages/db/prisma/test.db (schema-anchored path) and is re-created by the
 * vitest global setup via `prisma migrate deploy`.
 */

export const TEST_DATABASE_URL = 'file:./test.db';

export function createTestClient(datasourceUrl: string = TEST_DATABASE_URL): PrismaClient {
  return new PrismaClient({ datasourceUrl });
}

export async function prepareTestClient(datasourceUrl: string = TEST_DATABASE_URL): Promise<PrismaClient> {
  const client = createTestClient(datasourceUrl);
  await configureSqlitePragmas(client);
  return client;
}

/** Deletes all rows in FK-safe order. Integrations suites start from a clean slate. */
export async function cleanDatabase(client: PrismaClient): Promise<void> {
  await client.evaluation.deleteMany();
  await client.turn.deleteMany();
  await client.interviewSession.deleteMany();
  await client.llmConfig.deleteMany();
  await client.topicBank.deleteMany();
  await client.userPreferences.deleteMany();
}
