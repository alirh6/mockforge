import { randomBytes } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LLM_PROVIDER_PRESETS } from '@mockforge/contracts';
import { SecretBox, SecretCryptoError } from '@mockforge/crypto';
import { cleanDatabase, prepareTestClient } from '@mockforge/db/testing';
import { ConfigServiceError, LlmConfigService, llmKeyAad } from '../src/index';
import type { ProbeFetch, ProbeFetchResponse } from '../src/probe';

let prisma: Awaited<ReturnType<typeof prepareTestClient>>;
let service: LlmConfigService;

beforeAll(async () => {
  prisma = await prepareTestClient();
});

beforeEach(async () => {
  await cleanDatabase(prisma);
  const secrets = new SecretBox(randomBytes(32));
  service = new LlmConfigService({ prisma, secrets });
  await prisma.userPreferences.create({ data: { id: 'prefs_singleton' } });
});

function okModelsFetch(): ProbeFetch {
  return async () =>
    ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({ data: [{ id: 'm1' }, { id: 'm2' }] }),
    }) satisfies ProbeFetchResponse;
}

describe('LlmConfigService.create', () => {
  it('creates an OpenAI config with the key encrypted at rest', async () => {
    const view = await service.create('prefs_singleton', {
      label: 'Primary',
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1/',
      apiKey: 'sk-test-abcdef123456',
      model: 'gpt-4o-mini',
    });

    expect(view.hasApiKey).toBe(true);
    expect(view.apiKeyHint).toBe('sk-••••3456');
    expect(view.baseUrl).toBe('https://api.openai.com/v1');

    const raw = await prisma.$queryRawUnsafe<Array<{ apiKeyCipher: string | null }>>(
      'SELECT "apiKeyCipher" FROM "llm_configs" WHERE id = ?',
      view.id,
    );
    const cipher = raw[0]?.apiKeyCipher ?? '';
    expect(cipher.startsWith('mfenc-v1.')).toBe(true);
    expect(cipher.includes('sk-test-abcdef123456')).toBe(false);
  });

  it('applies the preset baseUrl and skips the key for Ollama', async () => {
    const view = await service.create('prefs_singleton', {
      label: 'Local',
      provider: 'ollama',
      model: 'llama3.1:8b',
    });
    expect(view.baseUrl).toBe(LLM_PROVIDER_PRESETS.ollama.defaultBaseUrl);
    expect(view.hasApiKey).toBe(false);
    expect(view.apiKeyHint).toBeNull();
  });

  it('rejects invalid drafts with VALIDATION_FAILED and flattened issues', async () => {
    try {
      await service.create('prefs_singleton', {
        label: 'Broken',
        provider: 'openai',
        model: 'gpt-4o-mini',
        apiKey: undefined,
      } as never);
      expect.unreachable('expected ConfigServiceError');
    } catch (cause) {
      expect(cause).toBeInstanceOf(ConfigServiceError);
      const error = cause as ConfigServiceError;
      expect(error.code).toBe('VALIDATION_FAILED');
      const fieldErrors = error.details as { fieldErrors: Record<string, string[]> };
      expect(fieldErrors.fieldErrors.apiKey).toBeDefined();
    }
  });

  it('rejects duplicate labels with DUPLICATE_LABEL', async () => {
    await service.create('prefs_singleton', {
      label: 'Primary',
      provider: 'ollama',
      model: 'llama3.1:8b',
    });
    await expect(
      service.create('prefs_singleton', { label: 'Primary', provider: 'ollama', model: 'qwen2.5-coder:14b' }),
    ).rejects.toMatchObject({ code: 'DUPLICATE_LABEL' } satisfies Partial<ConfigServiceError>);
  });

  it('rejects unknown preferences rows with NOT_FOUND', async () => {
    await expect(
      service.create('prefs_missing', { label: 'X', provider: 'ollama', model: 'm' }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' } satisfies Partial<ConfigServiceError>);
  });
});

describe('LlmConfigService.get', () => {
  it('masks by default and reveals the decrypted key on request', async () => {
    const created = await service.create('prefs_singleton', {
      label: 'Primary',
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-reveal-me-98765',
      model: 'gpt-4o',
    });

    const masked = await service.get(created.id);
    expect(masked.apiKey).toBeUndefined();
    expect(masked.hasApiKey).toBe(true);

    const revealed = await service.get(created.id, { revealSecret: true });
    expect(revealed.apiKey).toBe('sk-reveal-me-98765');
  });

  it('throws NOT_FOUND for a missing config', async () => {
    await expect(service.get('cfg_missing')).rejects.toMatchObject({
      code: 'NOT_FOUND',
    } satisfies Partial<ConfigServiceError>);
  });

  it('maps an undecryptable cipher to DECRYPTION_FAILED', async () => {
    const created = await service.create('prefs_singleton', {
      label: 'Primary',
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-corrupt-me',
      model: 'gpt-4o',
    });
    // Simulate master-key rotation / ciphertext corruption: valid envelope
    // shape, garbage ciphertext that can never authenticate.
    const corrupted =
      'mfenc-v1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.AAAA';
    await prisma.$executeRawUnsafe('UPDATE "llm_configs" SET "apiKeyCipher" = ? WHERE id = ?', corrupted, created.id);

    await expect(service.get(created.id, { revealSecret: true })).rejects.toMatchObject({
      code: 'DECRYPTION_FAILED',
    } satisfies Partial<ConfigServiceError>);
    // And the underlying cause is a GCM auth failure, not a parse error.
    try {
      await service.get(created.id, { revealSecret: true });
    } catch (cause) {
      expect((cause as ConfigServiceError).cause).toBeInstanceOf(SecretCryptoError);
    }
  });
});

describe('LlmConfigService.update', () => {
  it('rotates the API key and refreshes the hint', async () => {
    const created = await service.create('prefs_singleton', {
      label: 'Primary',
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-old-key-1234567',
      model: 'gpt-4o',
    });
    const updated = await service.update(created.id, { apiKey: 'sk-new-key-7654321' });
    expect(updated.apiKeyHint).toBe('sk-••••4321');
    const revealed = await service.get(created.id, { revealSecret: true });
    expect(revealed.apiKey).toBe('sk-new-key-7654321');
  });

  it('blocks provider switches that would leave a required key missing', async () => {
    const created = await service.create('prefs_singleton', {
      label: 'Local',
      provider: 'ollama',
      model: 'llama3.1:8b',
    });
    await expect(service.update(created.id, { provider: 'openai' })).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    } satisfies Partial<ConfigServiceError>);
  });

  it('merges patch onto stored values and re-validates the whole draft', async () => {
    const created = await service.create('prefs_singleton', {
      label: 'Primary',
      provider: 'groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: 'gsk-test-123456',
      model: 'llama-3.3-70b-versatile',
    });
    const updated = await service.update(created.id, { temperature: 0.2, maxOutputTokens: 4096 });
    expect(updated.temperature).toBe(0.2);
    expect(updated.maxOutputTokens).toBe(4096);
    expect(updated.model).toBe('llama-3.3-70b-versatile');
    expect(updated.baseUrl).toBe('https://api.groq.com/openai/v1');
  });
});

describe('LlmConfigService.setDefault', () => {
  it('maintains exactly one default and syncs the preferences pointer', async () => {
    const first = await service.create('prefs_singleton', {
      label: 'First',
      provider: 'ollama',
      model: 'llama3.1:8b',
    });
    const second = await service.create('prefs_singleton', {
      label: 'Second',
      provider: 'ollama',
      model: 'qwen2.5-coder:14b',
    });

    await service.setDefault('prefs_singleton', first.id);
    const prefsAfterFirst = await prisma.userPreferences.findUniqueOrThrow({ where: { id: 'prefs_singleton' } });
    expect(prefsAfterFirst.defaultLlmConfigId).toBe(first.id);

    await service.setDefault('prefs_singleton', second.id);
    const configs = await prisma.llmConfig.findMany();
    const defaults = configs.filter((config) => config.isDefault);
    expect(defaults).toHaveLength(1);
    expect(defaults[0]?.id).toBe(second.id);

    const prefs = await prisma.userPreferences.findUniqueOrThrow({ where: { id: 'prefs_singleton' } });
    expect(prefs.defaultLlmConfigId).toBe(second.id);
  });
});

describe('LlmConfigService.validateConnectivity', () => {
  it('persists ok status after a successful probe', async () => {
    const created = await service.create('prefs_singleton', {
      label: 'Primary',
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-probe-me-123',
      model: 'gpt-4o',
    });
    const result = await service.validateConnectivity(created.id, { fetchImpl: okModelsFetch(), retries: 0 });
    expect(result.status).toBe('ok');

    const reloaded = await service.get(created.id);
    expect(reloaded.lastValidationStatus).toBe('ok');
    expect(reloaded.lastValidatedAt).toBeInstanceOf(Date);
  });

  it('persists auth_failed without throwing', async () => {
    const created = await service.create('prefs_singleton', {
      label: 'Primary',
      provider: 'groq',
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: 'gsk-bad-key',
      model: 'llama-3.3-70b-versatile',
    });
    const failing: ProbeFetch = async () =>
      ({
        ok: false,
        status: 401,
        statusText: 'Unauthorized',
        json: async () => ({ error: 'bad key' }),
      }) satisfies ProbeFetchResponse;
    const result = await service.validateConnectivity(created.id, { fetchImpl: failing, retries: 0 });
    expect(result.status).toBe('auth_failed');
    expect((await service.get(created.id)).lastValidationStatus).toBe('auth_failed');
  });

  it('never sends the stored key for authScheme-none providers', async () => {
    const created = await service.create('prefs_singleton', {
      label: 'Local',
      provider: 'ollama',
      model: 'llama3.1:8b',
    });
    let seenAuthHeader: string | undefined;
    const spying: ProbeFetch = async (_url, init) => {
      seenAuthHeader = init.headers.authorization;
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        json: async () => ({ data: [{ id: 'local-model' }] }),
      } satisfies ProbeFetchResponse;
    };
    await service.validateConnectivity(created.id, { fetchImpl: spying, retries: 0 });
    expect(seenAuthHeader).toBeUndefined();
  });
});

describe('LlmConfigService.remove', () => {
  it('deletes the row and surfaces NOT_FOUND afterwards', async () => {
    const created = await service.create('prefs_singleton', {
      label: 'Primary',
      provider: 'ollama',
      model: 'm',
    });
    await service.remove(created.id);
    await expect(service.get(created.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
    } satisfies Partial<ConfigServiceError>);
  });
});

describe('key AAD binding', () => {
  it('binds ciphertexts to their config id', () => {
    expect(llmKeyAad('cfg_123')).toBe('mf:llm-config:cfg_123');
  });
});
