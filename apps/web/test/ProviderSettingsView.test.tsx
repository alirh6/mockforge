// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProviderSettingsView } from '../src/components/ProviderSettingsView';

const fixtures = vi.hoisted(() => ({
  configs: [
    {
      id: 'cfg-1',
      label: 'Local Ollama',
      provider: 'ollama',
      baseUrl: 'http://localhost:11434/v1',
      model: 'llama3.1:8b',
      temperature: 0.7,
      topP: 1,
      maxOutputTokens: 2048,
      requestTimeoutMs: 60000,
      maxRetries: 3,
      isDefault: true,
      apiKeyHint: null,
      hasApiKey: false,
      lastValidatedAt: null,
      lastValidationStatus: null,
      createdAt: '2026-11-01T10:00:00.000Z',
      updatedAt: '2026-11-01T10:00:00.000Z',
    },
    {
      id: 'cfg-2',
      label: 'Primary OpenAI',
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      temperature: 0.4,
      topP: 1,
      maxOutputTokens: 2048,
      requestTimeoutMs: 60000,
      maxRetries: 3,
      isDefault: false,
      apiKeyHint: 'sk-••••3456',
      hasApiKey: true,
      lastValidatedAt: null,
      lastValidationStatus: 'ok',
      createdAt: '2026-11-01T11:00:00.000Z',
      updatedAt: '2026-11-01T11:00:00.000Z',
    },
  ],
  createdConfig: {
    id: 'cfg-3',
    label: 'Groq fast',
    provider: 'groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    temperature: 0.7,
    topP: 1,
    maxOutputTokens: 2048,
    requestTimeoutMs: 60000,
    maxRetries: 3,
    isDefault: false,
    apiKeyHint: 'gsk••••4321',
    hasApiKey: true,
    lastValidatedAt: null,
    lastValidationStatus: null,
    createdAt: '2026-11-02T09:00:00.000Z',
    updatedAt: '2026-11-02T09:00:00.000Z',
  },
}));

function baseFetchMock(): ReturnType<typeof vi.fn> {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url === '/api/llm-configs' && method === 'GET') {
      return new Response(JSON.stringify(fixtures.configs), { status: 200 });
    }
    if (url === '/api/llm-configs/cfg-1/validate' && method === 'POST') {
      return new Response(
        JSON.stringify({ status: 'ok', httpStatus: 200, latencyMs: 12, attempts: 1, modelsSample: ['llama3.1:8b'], detail: null }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ code: 'NOT_FOUND', message: `unmocked ${method} ${url}` }), { status: 404 });
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ProviderSettingsView', () => {
  it('renders configs with masked key hints and default badge, never plaintext keys', async () => {
    vi.stubGlobal('fetch', baseFetchMock());
    render(<ProviderSettingsView />);

    expect(await screen.findByText('Local Ollama')).toBeTruthy();
    expect(screen.getByText('Primary OpenAI')).toBeTruthy();
    expect(screen.getByText(/sk-••••3456/)).toBeTruthy();
    expect(screen.getByText('default')).toBeTruthy();
    // No plaintext key material anywhere.
    expect(document.body.textContent).not.toContain('sk-real-secret');
  });

  it('runs the connectivity probe and shows the classified result', async () => {
    const user = userEvent.setup();
    const fetchMock = baseFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    render(<ProviderSettingsView />);

    await screen.findByText('Local Ollama');
    const ollamaCard = screen.getByText('Local Ollama').closest('li');
    if (ollamaCard === null) {
      throw new Error('Local Ollama config card not rendered');
    }
    await user.click(within(ollamaCard as HTMLElement).getByRole('button', { name: 'Validate endpoint' }));

    await waitFor(() => expect(within(ollamaCard as HTMLElement).getByText(/probe: ok/)).toBeTruthy());
    expect(within(ollamaCard as HTMLElement).getByText(/models: llama3.1:8b/)).toBeTruthy();
    const validateCall = fetchMock.mock.calls.find((call) => String(call[0]).endsWith('/cfg-1/validate'));
    expect(validateCall).toBeDefined();
    expect(validateCall?.[1]?.method).toBe('POST');
  });

  it('validates the form client-side and blocks submit when a required key is missing', async () => {
    const user = userEvent.setup();
    const fetchMock = baseFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    render(<ProviderSettingsView />);

    await screen.findByText('Local Ollama');
    await user.click(screen.getByRole('button', { name: /New provider/ }));

    await user.type(await screen.findByLabelText('Label'), 'Broken OpenAI');
    // provider stays 'openai'; no key entered; model filled
    await user.type(screen.getByLabelText('Model'), 'gpt-4o-mini');
    await user.click(screen.getByRole('button', { name: 'Create config' }));

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText(/OpenAI requires an API key/)).toBeTruthy();
    // No POST was issued for the config create.
    expect(fetchMock.mock.calls.some((call) => String(call[0]) === '/api/llm-configs' && call[1]?.method === 'POST')).toBe(false);
  });

  it('creates a valid config and refreshes the list', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url === '/api/llm-configs' && method === 'GET') {
        return new Response(JSON.stringify([...fixtures.configs, fixtures.createdConfig]), { status: 200 });
      }
      if (url === '/api/llm-configs' && method === 'POST') {
        return new Response(JSON.stringify(fixtures.createdConfig), { status: 201 });
      }
      return new Response(JSON.stringify({ code: 'NOT_FOUND', message: `unmocked ${method} ${url}` }), { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<ProviderSettingsView />);

    await screen.findByText('Local Ollama');
    await user.click(screen.getByRole('button', { name: /New provider/ }));

    await user.type(await screen.findByLabelText('Label'), 'Groq fast');
    await user.selectOptions(screen.getByLabelText('Provider'), 'groq');
    await user.type(screen.getByLabelText('API key'), 'gsk-real-secret-654321');
    await user.type(screen.getByLabelText('Model'), 'llama-3.3-70b-versatile');
    await user.click(screen.getByRole('button', { name: 'Create config' }));

    await waitFor(() => expect(screen.getByText('Groq fast')).toBeTruthy());
    const postBody = JSON.parse(String(fetchMock.mock.calls.find((call) => String(call[0]) === '/api/llm-configs' && call[1]?.method === 'POST')?.[1]?.body) ?? '{}') as {
      apiKey?: string;
      provider?: string;
    };
    expect(postBody.provider).toBe('groq');
    expect(postBody.apiKey).toBe('gsk-real-secret-654321'); // sent to the local API only, over the loopback
  });
});
