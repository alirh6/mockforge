import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, resetTestData, type TestHarness } from './helpers';

let harness: TestHarness;

beforeAll(async () => {
  harness = await createHarness();
});

beforeEach(async () => {
  await resetTestData(harness.prisma);
});

afterAll(async () => {
  await harness.app.close();
});

describe('LLM config routes', () => {
  it('creates an Ollama config with the preset baseUrl and no key', async () => {
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/llm-configs',
      payload: { label: 'Local', provider: 'ollama', model: 'llama3.1:8b' },
    });
    expect(response.statusCode).toBe(201);
    const view = response.json() as Record<string, unknown>;
    expect(view.baseUrl).toBe('http://localhost:11434/v1');
    expect(view.hasApiKey).toBe(false);
    expect(view.apiKeyHint).toBeNull();
    // Plaintext/ciphertext never appear in API views.
    expect(JSON.stringify(view)).not.toContain('apiKeyCipher');
  });

  it('creates an OpenAI config with a masked key hint only', async () => {
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/llm-configs',
      payload: {
        label: 'Primary',
        provider: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'sk-test-abcdef123456',
        model: 'gpt-4o-mini',
      },
    });
    expect(response.statusCode).toBe(201);
    const view = response.json() as Record<string, unknown>;
    expect(view.hasApiKey).toBe(true);
    expect(view.apiKeyHint).toBe('sk-••••3456');
    expect(JSON.stringify(view)).not.toContain('sk-test-abcdef123456');
  });

  it('rejects invalid providers/keys with 400 and field errors', async () => {
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/llm-configs',
      payload: { label: 'Broken', provider: 'openai', model: 'gpt-4o-mini' },
    });
    expect(response.statusCode).toBe(400);
    const body = response.json() as { code: string; details: { fieldErrors: Record<string, string[]> } };
    expect(body.code).toBe('VALIDATION_FAILED');
    expect(body.details.fieldErrors.apiKey).toBeDefined();
  });

  it('rejects duplicate labels with 409', async () => {
    for (let i = 0; i < 2; i += 1) {
      const response = await harness.app.inject({
        method: 'POST',
        url: '/api/llm-configs',
        payload: { label: 'Same', provider: 'ollama', model: 'llama3.1:8b' },
      });
      expect([201, 409]).toContain(response.statusCode);
      if (i === 1) {
        expect(response.statusCode).toBe(409);
        expect(response.json()).toMatchObject({ code: 'DUPLICATE_LABEL' });
      }
    }
  });

  it('updates sampling parameters and rotates the key hint', async () => {
    const created = await harness.app.inject({
      method: 'POST',
      url: '/api/llm-configs',
      payload: { label: 'Primary', provider: 'groq', baseUrl: 'https://api.groq.com/openai/v1', apiKey: 'gsk-old-key-123456', model: 'llama-3.3-70b-versatile' },
    });
    const { id } = created.json() as { id: string };

    const updated = await harness.app.inject({
      method: 'PATCH',
      url: `/api/llm-configs/${id}`,
      payload: { temperature: 0.2, apiKey: 'gsk-new-key-654321' },
    });
    expect(updated.statusCode).toBe(200);
    const view = updated.json() as Record<string, unknown>;
    expect(view.temperature).toBe(0.2);
    expect(view.apiKeyHint).toBe('gsk••••4321');
    expect(JSON.stringify(view)).not.toContain('gsk-new-key-654321');
  });

  it('supports exclusive default selection', async () => {
    const first = await harness.app.inject({
      method: 'POST',
      url: '/api/llm-configs',
      payload: { label: 'A', provider: 'ollama', model: 'llama3.1:8b' },
    });
    const second = await harness.app.inject({
      method: 'POST',
      url: '/api/llm-configs',
      payload: { label: 'B', provider: 'ollama', model: 'qwen2.5-coder:14b' },
    });
    const a = first.json() as { id: string };
    const b = second.json() as { id: string };

    const setDefault = await harness.app.inject({ method: 'POST', url: `/api/llm-configs/${b.id}/default` });
    expect(setDefault.statusCode).toBe(200);

    const list = await harness.app.inject({ method: 'GET', url: '/api/llm-configs' });
    const views = list.json() as Array<{ id: string; isDefault: boolean }>;
    expect(views.filter((view) => view.isDefault)).toHaveLength(1);
    expect(views.find((view) => view.isDefault)?.id).toBe(b.id);
    expect(a.id).not.toBe(b.id);
  });

  it('validates connectivity through the injected transport and persists the result', async () => {
    const created = await harness.app.inject({
      method: 'POST',
      url: '/api/llm-configs',
      payload: { label: 'Primary', provider: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-validate-me-123', model: 'gpt-4o-mini' },
    });
    const { id } = created.json() as { id: string };

    harness.fetchRef.current = async () =>
      new Response(JSON.stringify({ data: [{ id: 'gpt-4o-mini' }] }), { status: 200, headers: { 'content-type': 'application/json' } });

    const validated = await harness.app.inject({ method: 'POST', url: `/api/llm-configs/${id}/validate` });
    expect(validated.statusCode).toBe(200);
    const probe = validated.json() as { status: string; modelsSample: string[] };
    expect(probe.status).toBe('ok');
    expect(probe.modelsSample).toEqual(['gpt-4o-mini']);

    const reloaded = await harness.app.inject({ method: 'GET', url: `/api/llm-configs/${id}` });
    const view = reloaded.json() as { lastValidationStatus: string | null; lastValidatedAt: string | null };
    expect(view.lastValidationStatus).toBe('ok');
    expect(view.lastValidatedAt).not.toBeNull();
  });

  it('deletes configs and reports 404 afterwards', async () => {
    const created = await harness.app.inject({
      method: 'POST',
      url: '/api/llm-configs',
      payload: { label: 'Doomed', provider: 'ollama', model: 'm' },
    });
    const { id } = created.json() as { id: string };

    const removed = await harness.app.inject({ method: 'DELETE', url: `/api/llm-configs/${id}` });
    expect(removed.statusCode).toBe(204);

    const missing = await harness.app.inject({ method: 'GET', url: `/api/llm-configs/${id}` });
    expect(missing.statusCode).toBe(404);
  });
});
