import 'dotenv/config';
import { configureSqlitePragmas, createPrismaClient } from '../src/client';
import { registerShutdownHooks } from '../src/shutdown';
import { seedAll } from './seed-run';

async function main(): Promise<number> {
  const client = createPrismaClient({ log: ['warn', 'error'] });
  const unregisterShutdown = registerShutdownHooks(client);

  try {
    await configureSqlitePragmas(client);
    const report = await seedAll(client);

    console.log('[mockforge] seed complete');
    console.log(`  preferences : ${report.preferencesId}`);
    console.log(`  topics      : ${report.topicsUpserted}`);
    for (const [track, count] of Object.entries(report.topicsByTrack)) {
      console.log(`    - ${track}: ${count}`);
    }
    return 0;
  } finally {
    unregisterShutdown();
    await client.$disconnect();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((cause: unknown) => {
    console.error('[mockforge] seed failed:', cause instanceof Error ? cause.message : cause);
    process.exitCode = 1;
  });
