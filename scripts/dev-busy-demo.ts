import { createPrismaClient, configureSqlitePragmas } from '../packages/db/src/client';
import { TEST_DATABASE_URL } from '../packages/db/src/testing';

/**
 * TEMPORARY demonstration (deleted after use): two independent PrismaClient
 * instances = two real SQLite connections. Client A holds the write lock in
 * an interactive transaction; client B's write must contend. Observes the
 * actual error raised after busy_timeout expires.
 */
async function main(): Promise<void> {
  const a = createPrismaClient({ datasourceUrl: TEST_DATABASE_URL });
  const b = createPrismaClient({ datasourceUrl: TEST_DATABASE_URL });
  await configureSqlitePragmas(a);
  await configureSqlitePragmas(b);

  await a.userPreferences.upsert({ where: { id: 'busy_demo' }, update: {}, create: { id: 'busy_demo' } });

  const holder = a.$transaction(
    async (tx) => {
      await tx.userPreferences.update({ where: { id: 'busy_demo' }, data: { theme: 'holding-lock' } });
      console.log('A: acquired write lock, holding for 6s...');
      await new Promise((resolve) => setTimeout(resolve, 6_000));
      await tx.userPreferences.update({ where: { id: 'busy_demo' }, data: { theme: 'terminal-dark' } });
      console.log('A: transaction committed, lock released');
    },
    { timeout: 15_000 },
  );

  await new Promise((resolve) => setTimeout(resolve, 500)); // let A acquire the lock first
  const startedAt = Date.now();
  try {
    await b.userPreferences.update({ where: { id: 'busy_demo' }, data: { theme: 'b-tried-to-write' } });
    console.log(`B: write SUCCEEDED after ${Date.now() - startedAt}ms (unexpected if lock held)`);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    console.log(`B: write FAILED after ${Date.now() - startedAt}ms with: ${message.split('\n')[0]}`);
  }

  await holder;
  await a.userPreferences.delete({ where: { id: 'busy_demo' } });
  await a.$disconnect();
  await b.$disconnect();
}

main()
  .then(() => {
    process.exitCode = 0;
  })
  .catch((cause: unknown) => {
    console.error('busy demo failed:', cause instanceof Error ? cause.message : cause);
    process.exitCode = 1;
  });
