import { execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaClient } from '@prisma/client';

/**
 * Demonstrates the documented rollback procedure from docs/DATA-MODEL.md on a
 * DISPOSABLE database (packages/db/prisma/rollback-demo.db). It never touches
 * dev.db or test.db and deletes the disposable files when done.
 *
 * It establishes, with real Prisma 6 CLI behavior:
 *   1. `prisma migrate resolve --rolled-back` is failed-migration *recovery*:
 *      it marks the journal row as rolled back and a later `migrate deploy`
 *      RE-APPLIES the migration — it is not a revert of an applied change.
 *   2. Reverting an applied schema change is: run the paired down-SQL, then
 *      reconcile the journal (journal-cleanup SQL) so state is consistent.
 */

const SCHEMA = join('packages', 'db', 'prisma', 'schema.prisma');
const DEMO_URL = 'file:./rollback-demo.db'; // schema-anchored -> packages/db/prisma/rollback-demo.db
const MIGRATION_NAME = '20261101185711_init_phase1';
const DOWN_FILE = join('packages', 'db', 'prisma', 'rollbacks', '0001_init.down.sql');
const JOURNAL_CLEANUP_FILE = join('packages', 'db', 'prisma', 'rollbacks', '0001_init.journal-cleanup.sql');

const demoDbPath = join(process.cwd(), 'packages', 'db', 'prisma', 'rollback-demo.db');

function prismaCli(args: string[]): void {
  execFileSync('npx', args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, DATABASE_URL: DEMO_URL },
  });
}

async function inspect(label: string): Promise<{ appTables: number; journalRows: number }> {
  const client = new PrismaClient({ datasourceUrl: DEMO_URL });
  try {
    const tables = await client.$queryRawUnsafe<Array<{ name: string }>>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '_prisma_migrations' ORDER BY name",
    );
    const journal = await client.$queryRawUnsafe<
      Array<{ migration_name: string; finished_at: unknown; rolled_back_at: unknown }>
    >('SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations" ORDER BY migration_name');
    console.log(`\n--- ${label} ---`);
    console.log(`  app tables (${tables.length}): ${tables.map((t) => t.name).join(', ') || '(none)'}`);
    if (journal.length === 0) {
      console.log('  journal: (empty)');
    }
    for (const row of journal) {
      console.log(
        `  journal: ${row.migration_name} finished_at=${row.finished_at === null ? 'NULL' : 'set'} rolled_back_at=${row.rolled_back_at === null ? 'NULL' : 'set'}`,
      );
    }
    return { appTables: tables.length, journalRows: journal.length };
  } finally {
    await client.$disconnect();
  }
}

async function main(): Promise<number> {
  console.log('=== Rollback procedure demonstration (disposable DB only) ===');
  console.log(`Database: ${demoDbPath} (created and deleted by this script)\n`);

  let failed = false;
  try {
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      const p = `${demoDbPath}${suffix}`;
      if (existsSync(p)) {
        rmSync(p, { force: true });
      }
    }

    console.log('\n[STEP 1] Apply the migration on the disposable DB (prisma migrate deploy)');
    prismaCli(['prisma', 'migrate', 'deploy', '--schema', SCHEMA]);
    const afterDeploy = await inspect('after migrate deploy: migration applied');

    console.log('\n[STEP 2] What `migrate resolve --rolled-back` does to an APPLIED migration');
    let recoveryNote = '';
    try {
      prismaCli(['prisma', 'migrate', 'resolve', '--rolled-back', MIGRATION_NAME, '--schema', SCHEMA]);
      await inspect('after resolve --rolled-back: journal row marked rolled back');
      console.log('\n[STEP 3] Run `prisma migrate deploy` again to observe the semantics');
      prismaCli(['prisma', 'migrate', 'deploy', '--schema', SCHEMA]);
      const afterReApply = await inspect('after second migrate deploy');
      recoveryNote =
        afterReApply.appTables === afterDeploy.appTables
          ? 'OBSERVED: `migrate deploy` RE-APPLIED the migration -> `resolve --rolled-back` is recovery for FAILED migrations, not a revert of applied ones.'
          : 'OBSERVED: `migrate deploy` did not re-apply — see journal state above.';
    } catch (cause) {
      recoveryNote = `OBSERVED: Prisma refused resolve --rolled-back on a successfully applied migration (${cause instanceof Error ? cause.message.split('\n')[0] : String(cause)}). It is strictly a failed-migration recovery tool.`;
      console.log(`\n  ${recoveryNote}`);
    }

    console.log('\n[STEP 4] Documented revert: execute the paired down-migration');
    prismaCli(['prisma', 'db', 'execute', '--file', DOWN_FILE, '--schema', SCHEMA]);
    const afterDown = await inspect('after down-SQL: schema reverted, journal still says applied (mismatch)');

    console.log('\n[STEP 5] Reconcile the journal (journal-cleanup SQL)');
    prismaCli(['prisma', 'db', 'execute', '--file', JOURNAL_CLEANUP_FILE, '--schema', SCHEMA]);
    const afterCleanup = await inspect('after journal cleanup: pristine state (deploy would re-apply a fixed migration)');

    console.log('\n=== Assertions ===');
    const checks: Array<[string, boolean]> = [
      ['migration applied on disposable DB (6 app tables, journal row applied)', afterDeploy.appTables === 6 && afterDeploy.journalRows === 1],
      ['down-migration dropped all app tables', afterDown.appTables === 0],
      ['journal still recorded the migration as applied after down-SQL', afterDown.journalRows === 1],
      ['journal cleanup restored a pristine (empty) journal', afterCleanup.appTables === 0 && afterCleanup.journalRows === 0],
    ];
    for (const [name, passed] of checks) {
      console.log(`  [${passed ? 'PASS' : 'FAIL'}] ${name}`);
      if (!passed) failed = true;
    }
    console.log('\nThe disposable database has been deleted. dev.db and test.db were never touched.');
    return failed ? 1 : 0;
  } finally {
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      const p = `${demoDbPath}${suffix}`;
      if (existsSync(p)) {
        rmSync(p, { force: true });
      }
    }
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((cause: unknown) => {
    console.error('Rollback demonstration failed:', cause instanceof Error ? cause.message : cause);
    process.exitCode = 1;
  });
