import { execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { TEST_DATABASE_URL } from '../../packages/db/src/testing';

const prismaDir = join(process.cwd(), 'packages', 'db', 'prisma');

/**
 * Recreates the integration database (packages/db/prisma/test.db) from the
 * committed migrations before any test runs. Runs once per vitest invocation.
 */
export default function globalSetup(): void {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const filePath = join(prismaDir, `test.db${suffix}`);
    if (existsSync(filePath)) {
      rmSync(filePath, { force: true });
    }
  }

  execFileSync('npx', ['prisma', 'migrate', 'deploy', '--schema', join(prismaDir, 'schema.prisma')], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, DATABASE_URL: TEST_DATABASE_URL },
  });
}
