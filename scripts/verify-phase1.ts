import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { loadAppEnv, LlmConfigService } from '@mockforge/config';
import {
  LLM_PROVIDER_PRESETS,
  normalizeBaseUrl,
  probingQuestionsSchema,
  topicEvaluationFocusSchema,
} from '@mockforge/contracts';
import { SecretBox, SecretCryptoError, resolveMasterKey } from '@mockforge/crypto';
import {
  createPrismaClient,
  configureSqlitePragmas,
  ensureDefaultPreferences,
  getDatabaseHealth,
  parseJsonField,
} from '@mockforge/db';
import { seedAll } from '../packages/db/prisma/seed-run';
import { z } from 'zod';

interface CheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

const results: CheckResult[] = [];

function record(name: string, passed: boolean, detail: string): void {
  results.push({ name, passed, detail });
  console.log(`  [${passed ? 'PASS' : 'FAIL'}] ${name} — ${detail}`);
}

async function main(): Promise<number> {
  console.log('=== MockForge Phase 1 verification ===\n');

  // 1. Environment
  const env = loadAppEnv();
  record('1. Environment config', true, `NODE_ENV=${env.NODE_ENV} LOG_LEVEL=${env.LOG_LEVEL}`);

  // 2. Master key
  const master = resolveMasterKey({ envValue: env.MOCKFORGE_MASTER_KEY, keyFile: env.MOCKFORGE_MASTER_KEY_FILE });
  record(
    '2. Master key',
    master.key.length === 32,
    `source=${master.source}${master.keyFile !== null ? ` file=${master.keyFile}` : ''} (value never printed)`,
  );

  // 3. AES-256-GCM round-trip + tamper detection
  const box = new SecretBox(master.key);
  const sampleSecret = 'sk-verify-roundtrip-9876543210';
  const envelope = box.encryptSecret(sampleSecret, 'mf:verify');
  let tamperOutcome = 'no error';
  try {
    box.decryptSecret(`${envelope.slice(0, -1)}${envelope.endsWith('A') ? 'B' : 'A'}`, 'mf:verify');
  } catch (cause) {
    tamperOutcome = cause instanceof SecretCryptoError ? cause.code : 'unexpected';
  }
  record(
    '3. AES-256-GCM',
    box.decryptSecret(envelope, 'mf:verify') === sampleSecret && tamperOutcome === 'DECRYPTION_FAILED',
    `round-trip ok; tamper detection -> ${tamperOutcome}`,
  );

  // 4. Provider presets + normalization (offline)
  const presetDetails = (['openai', 'groq', 'ollama'] as const)
    .map((id) => `${id} -> ${normalizeBaseUrl(LLM_PROVIDER_PRESETS[id].defaultBaseUrl)}`)
    .join(' | ');
  record('4. Provider registry', true, presetDetails);

  // 5-6. Database
  const client = createPrismaClient({ log: ['error'] });
  try {
    await configureSqlitePragmas(client);
    const health = await getDatabaseHealth(client);
    record(
      '5. Database health',
      health.ok,
      `journal=${health.journalMode} foreign_keys=${health.foreignKeysEnabled} latency=${health.latencyMs}ms${health.error !== null ? ` error=${health.error}` : ''}`,
    );

    let migrationCount = 0;
    try {
      const rows = await client.$queryRawUnsafe<Array<{ n: bigint }>>('SELECT COUNT(*) AS n FROM "_prisma_migrations"');
      migrationCount = Number(rows[0]?.n ?? 0);
    } catch {
      migrationCount = 0;
    }
    record(
      '6. Migrations applied',
      migrationCount >= 1,
      migrationCount >= 1 ? `${migrationCount} migration(s) recorded` : 'none found — run `npm run db:migrate`',
    );

    // 7. Preferences singleton
    const preferences = await ensureDefaultPreferences(client);
    record('7. Preferences singleton', preferences.id === 'prefs_singleton', `id=${preferences.id}`);

    // 8. Topic bank
    const seedReport = await seedAll(client);
    const topicCount = await client.topicBank.count();
    const trackSummary = Object.entries(seedReport.topicsByTrack)
      .map(([track, count]) => `${track}:${count}`)
      .join(', ');
    record('8. Topic bank seeded', topicCount >= 6, `${topicCount} topics (upserted ${seedReport.topicsUpserted}) [${trackSummary}]`);

    // 9. Topic JSON integrity (read-back validation)
    const sampleTopic = await client.topicBank.findFirst({ orderBy: { sortOrder: 'asc' } });
    let jsonOk = false;
    let jsonDetail = 'no topics present';
    if (sampleTopic !== null) {
      const questions = parseJsonField('probingQuestionsJson', sampleTopic.probingQuestionsJson, probingQuestionsSchema);
      const focus = parseJsonField('evaluationFocusJson', sampleTopic.evaluationFocusJson, topicEvaluationFocusSchema);
      const tags = parseJsonField('tagsJson', sampleTopic.tagsJson, z.array(z.string().min(1)));
      jsonOk =
        questions !== null &&
        questions.length >= 4 &&
        tags !== null &&
        tags.length >= 2 &&
        focus !== null &&
        focus.depth.length >= 2;
      jsonDetail = `parsed '${sampleTopic.slug}': ${questions?.length ?? 0} probing questions, ${tags?.length ?? 0} tags, 4-pillar focus present=${focus !== null}`;
    }
    record('9. Topic JSON integrity', jsonOk, jsonDetail);

    // 10-13. Configuration engine smoke test (non-destructive; rows removed below)
    const service = new LlmConfigService({ prisma: client, secrets: box });
    const stamp = Date.now();

    const local = await service.create(preferences.id, {
      label: `verify-ollama-${stamp}`,
      provider: 'ollama',
      model: 'llama3.1:8b',
    });
    record(
      '10. Config create (preset baseUrl)',
      local.baseUrl === LLM_PROVIDER_PRESETS.ollama.defaultBaseUrl && local.hasApiKey === false,
      `baseUrl=${local.baseUrl} hasApiKey=${local.hasApiKey}`,
    );

    const cloud = await service.create(preferences.id, {
      label: `verify-openai-${stamp}`,
      provider: 'openai',
      model: 'gpt-4o-mini',
      apiKey: 'sk-verify-at-rest-abcdef123456',
    });
    const rawRows = await client.$queryRawUnsafe<Array<{ apiKeyCipher: string | null }>>(
      'SELECT "apiKeyCipher" FROM "llm_configs" WHERE id = ?',
      cloud.id,
    );
    const cipher = rawRows[0]?.apiKeyCipher ?? '';
    record(
      '11. Encryption at rest',
      cipher.startsWith('mfenc-v1.') && !cipher.includes('sk-verify'),
      `cipher=${cipher.slice(0, 12)}... (plaintext absent)`,
    );

    const revealed = await service.get(cloud.id, { revealSecret: true });
    const masked = await service.get(cloud.id);
    record(
      '12. Decrypt + masking',
      revealed.apiKey === 'sk-verify-at-rest-abcdef123456' && masked.apiKeyHint === 'sk-••••3456',
      `hint=${masked.apiKeyHint}`,
    );

    await service.setDefault(preferences.id, local.id);
    const configs = await client.llmConfig.findMany({ where: { preferencesId: preferences.id } });
    const defaults = configs.filter((config) => config.isDefault);
    const prefsPointer = (await client.userPreferences.findUniqueOrThrow({ where: { id: preferences.id } }))
      .defaultLlmConfigId;
    record(
      '13. Default exclusivity',
      defaults.length === 1 && defaults[0]?.id === local.id && prefsPointer === local.id,
      'exactly one isDefault row; preferences.defaultLlmConfigId synced',
    );

    await service.remove(local.id);
    await service.remove(cloud.id);
    const remaining = await client.llmConfig.count({ where: { preferencesId: preferences.id } });
    record('14. Cleanup', remaining === 0, 'verification configs removed');

    // 15. Version-control secret hygiene
    const gitignoreLines = readFileSync('.gitignore', 'utf8')
      .split(/\r?\n/)
      .map((line) => line.trim());
    const requiredPatterns = ['.env', '*.key', '*.db', '*.db-wal', '*.db-shm', '*.db-journal', 'node_modules/'];
    const missingPatterns = requiredPatterns.filter((pattern) => !gitignoreLines.includes(pattern));
    record(
      '15. Secret-hygiene (.gitignore)',
      missingPatterns.length === 0,
      missingPatterns.length === 0
        ? `all patterns present: ${requiredPatterns.join(', ')}`
        : `missing: ${missingPatterns.join(', ')}`,
    );
  } finally {
    await client.$disconnect();
  }

  const failed = results.filter((result) => !result.passed);
  console.log(`\n=== ${results.length - failed.length}/${results.length} checks passed ===`);
  if (failed.length > 0) {
    console.log('Failed checks:');
    for (const result of failed) {
      console.log(`  - ${result.name}: ${result.detail}`);
    }
  }
  return failed.length === 0 ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((cause: unknown) => {
    console.error('\nVerification crashed:', cause instanceof Error ? cause.stack ?? cause.message : cause);
    console.error('Hint: run `npm install`, `npm run db:migrate`, then re-run `npm run verify`.');
    process.exitCode = 1;
  });
