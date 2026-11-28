import { describe, expect, it } from 'vitest';
import type { ProbeFetch, ProbeFetchResponse } from '../src/index';
import { probeProviderEndpoint } from '../src/index';

function jsonResponse(status: number, body: unknown): ProbeFetchResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    json: async () => body,
  };
}

function modelsBody(count: number): unknown {
  return { data: Array.from({ length: count }, (_, i) => ({ id: `model-${i}`, object: 'model' })) };
}

function stubFetch(handler: (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<ProbeFetchResponse>): {
  fetchImpl: ProbeFetch;
  calls: Array<{ url: string; headers: Record<string, string> }>;
} {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetchImpl: ProbeFetch = async (url, init) => {
    calls.push({ url, headers: init.headers });
    return handler(url, init);
  };
  return { fetchImpl, calls };
}

const baseInput = {
  provider: 'openai' as const,
  baseUrl: 'https://api.openai.com/v1',
  apiKey: 'sk-super-secret-987654',
  timeoutMs: 500,
  retries: 1,
  retryBaseDelayMs: 1,
  retryMaxDelayMs: 5,
};

describe('probeProviderEndpoint', () => {
  it('reports ok with a model sample on a compatible endpoint', async () => {
    const { fetchImpl, calls } = stubFetch(async () => jsonResponse(200, modelsBody(12)));
    const result = await probeProviderEndpoint({ ...baseInput, fetchImpl });

    expect(result.status).toBe('ok');
    expect(result.httpStatus).toBe(200);
    expect(result.attempts).toBe(1);
    expect(result.modelsSample).toEqual(['model-0', 'model-1', 'model-2', 'model-3', 'model-4']);
    expect(result.detail).toBeNull();
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/models');
    expect(calls[0]?.headers.authorization).toBe('Bearer sk-super-secret-987654');
  });

  it('classifies 401 as auth_failed and does not retry', async () => {
    const { fetchImpl, calls } = stubFetch(async () => jsonResponse(401, { error: 'bad key' }));
    const result = await probeProviderEndpoint({ ...baseInput, fetchImpl });

    expect(result.status).toBe('auth_failed');
    expect(result.httpStatus).toBe(401);
    expect(result.attempts).toBe(1);
    expect(calls).toHaveLength(1);
    expect(result.modelsSample).toEqual([]);
  });

  it('classifies 404 as endpoint_not_found', async () => {
    const { fetchImpl } = stubFetch(async () => jsonResponse(404, { error: 'no route' }));
    const result = await probeProviderEndpoint({ ...baseInput, fetchImpl });
    expect(result.status).toBe('endpoint_not_found');
  });

  it('retries 5xx and succeeds on a later attempt', async () => {
    let callCount = 0;
    const { fetchImpl } = stubFetch(async () => {
      callCount += 1;
      if (callCount < 3) {
        return jsonResponse(503, { error: 'unavailable' });
      }
      return jsonResponse(200, modelsBody(2));
    });
    const result = await probeProviderEndpoint({ ...baseInput, retries: 3, fetchImpl });

    expect(result.status).toBe('ok');
    expect(result.attempts).toBe(3);
    expect(result.modelsSample).toEqual(['model-0', 'model-1']);
  });

  it('exhausts retries on persistent 5xx and reports upstream_error', async () => {
    const { fetchImpl, calls } = stubFetch(async () => jsonResponse(500, { error: 'boom' }));
    const result = await probeProviderEndpoint({ ...baseInput, retries: 2, fetchImpl });

    expect(result.status).toBe('upstream_error');
    expect(result.httpStatus).toBe(500);
    expect(result.attempts).toBe(3);
    expect(calls).toHaveLength(3);
  });

  it('reports timeout when the endpoint never responds', async () => {
    const fetchImpl: ProbeFetch = async (_url, init) =>
      new Promise<ProbeFetchResponse>((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    const result = await probeProviderEndpoint({ ...baseInput, timeoutMs: 40, retries: 0, fetchImpl });

    expect(result.status).toBe('timeout');
    expect(result.attempts).toBe(1);
  });

  it('reports unreachable when fetch rejects immediately', async () => {
    const fetchImpl: ProbeFetch = async () => {
      throw new Error('ECONNREFUSED');
    };
    const result = await probeProviderEndpoint({ ...baseInput, retries: 0, fetchImpl });

    expect(result.status).toBe('unreachable');
    expect(result.detail).toContain('ECONNREFUSED');
  });

  it('flags a 200 response with a non-OpenAI body as invalid_response', async () => {
    const { fetchImpl } = stubFetch(async () => jsonResponse(200, '<html>not json</html>'));
    const result = await probeProviderEndpoint({ ...baseInput, fetchImpl });

    expect(result.status).toBe('invalid_response');
    expect(result.httpStatus).toBe(200);
  });

  it('omits the Authorization header for Ollama (authScheme none)', async () => {
    const { fetchImpl, calls } = stubFetch(async () => jsonResponse(200, modelsBody(1)));
    const result = await probeProviderEndpoint({
      ...baseInput,
      provider: 'ollama',
      baseUrl: 'http://localhost:11434/v1',
      fetchImpl,
    });

    expect(result.status).toBe('ok');
    expect(calls[0]?.url).toBe('http://localhost:11434/v1/models');
    expect(calls[0]?.headers.authorization).toBeUndefined();
  });

  it('never leaks the API key into any error detail', async () => {
    const { fetchImpl } = stubFetch(async () => jsonResponse(401, { error: 'nope' }));
    const result = await probeProviderEndpoint({ ...baseInput, fetchImpl });
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('sk-super-secret-987654');
  });

  it('normalizes a trailing-slash base URL before building the probe URL', async () => {
    const { fetchImpl, calls } = stubFetch(async () => jsonResponse(200, modelsBody(1)));
    await probeProviderEndpoint({ ...baseInput, baseUrl: 'https://api.openai.com/v1/', fetchImpl });
    expect(calls[0]?.url).toBe('https://api.openai.com/v1/models');
  });
});
