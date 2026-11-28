import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError } from '../src/lib/api';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api client', () => {
  it('lists topics and hits the right path', async () => {
    const fetchMock = vi.fn(async () => jsonResponse(200, [{ id: 't1', slug: 'a-topic', title: 'A topic' }]));
    vi.stubGlobal('fetch', fetchMock);

    const topics = await api.listTopics();
    expect(topics).toHaveLength(1);
    expect(topics[0]?.slug).toBe('a-topic');
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toBe('/api/topics');
  });

  it('creates sessions with a JSON POST body', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse(201, { id: 's1', status: 'CREATED', turns: [], meta: {} }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const session = await api.createSession({ topicSlug: 'db-isolation-anomalies', difficulty: 'STAFF' });
    expect(session.id).toBe('s1');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/sessions');
    expect(init.method).toBe('POST');
    expect(String(init.body)).toBe('{"topicSlug":"db-isolation-anomalies","difficulty":"STAFF"}');
  });

  it('maps 400 validation failures to ApiError with field errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(400, {
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          message: 'LLM provider configuration failed validation.',
          details: { fieldErrors: { apiKey: ['OpenAI requires an API key'] } },
        }),
      ),
    );

    const error = await api.createConfig({ label: 'x', provider: 'openai', model: 'm' }).then(
      () => {
        throw new Error('expected rejection');
      },
      (cause: unknown) => cause,
    );
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.status).toBe(400);
    expect(apiError.code).toBe('VALIDATION_FAILED');
    expect(apiError.fieldErrors?.apiKey).toEqual(['OpenAI requires an API key']);
  });

  it('handles 204 deletes without parsing a body', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.deleteConfig('cfg-1')).resolves.toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/llm-configs/cfg-1');
    expect(init.method).toBe('DELETE');
  });

  it('maps network failures to a NETWORK ApiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    const error = await api.health().then(
      () => {
        throw new Error('expected rejection');
      },
      (cause: unknown) => cause,
    );
    expect((error as ApiError).code).toBe('NETWORK');
    expect((error as ApiError).status).toBe(0);
  });
});
