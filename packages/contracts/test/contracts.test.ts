import { describe, expect, it } from 'vitest';
import {
  InvalidBaseUrlError,
  computeOverallScore,
  createInterviewSessionInputSchema,
  evaluationInputSchema,
  gapItemSchema,
  llmProviderConfigDraftSchema,
  normalizeBaseUrl,
  parseBaseUrl,
  topicSeedSchema,
} from '../src/index';

describe('llmProviderConfigDraftSchema', () => {
  const openaiBase = {
    label: 'Primary',
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: 'sk-test',
    model: 'gpt-4o-mini',
  };

  it('accepts a valid OpenAI config and applies defaults', () => {
    const parsed = llmProviderConfigDraftSchema.parse(openaiBase);
    expect(parsed.temperature).toBe(0.7);
    expect(parsed.topP).toBe(1);
    expect(parsed.maxOutputTokens).toBe(2048);
    expect(parsed.requestTimeoutMs).toBe(60_000);
    expect(parsed.maxRetries).toBe(3);
    expect(parsed.allowInsecureBase).toBe(false);
  });

  it('rejects plain http for cloud providers unless explicitly allowed', () => {
    const http = { ...openaiBase, baseUrl: 'http://api.openai.com/v1' };
    expect(() => llmProviderConfigDraftSchema.parse(http)).toThrowError();
    const allowed = llmProviderConfigDraftSchema.safeParse({ ...http, allowInsecureBase: true });
    expect(allowed.success).toBe(true);
  });

  it('allows plain http for Ollama by default', () => {
    const parsed = llmProviderConfigDraftSchema.parse({
      label: 'Local',
      provider: 'ollama',
      model: 'llama3.1:8b',
    });
    expect(parsed.baseUrl).toBeUndefined();
  });

  it('requires an API key for OpenAI', () => {
    const result = llmProviderConfigDraftSchema.safeParse({ ...openaiBase, apiKey: undefined });
    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((issue) => issue.path.join('.'));
      expect(paths).toContain('apiKey');
    }
  });

  it('requires a baseUrl for custom providers', () => {
    const result = llmProviderConfigDraftSchema.safeParse({
      label: 'Gateway',
      provider: 'custom',
      model: 'm',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((issue) => issue.path.join('.'));
      expect(paths).toContain('baseUrl');
    }
  });

  it('rejects embedded credentials, query strings, and fragments in baseUrl', () => {
    for (const bad of [
      'https://user:pass@api.example.com/v1',
      'https://api.example.com/v1?key=1',
      'https://api.example.com/v1#frag',
      'ftp://api.example.com/v1',
      'https://api.example.com/v1 with space',
    ]) {
      expect(() => llmProviderConfigDraftSchema.parse({ ...openaiBase, baseUrl: bad })).toThrowError();
    }
  });

  it('enforces numeric ranges on sampling and token limits', () => {
    expect(() =>
      llmProviderConfigDraftSchema.parse({ ...openaiBase, temperature: 2.5 }),
    ).toThrowError();
    expect(() =>
      llmProviderConfigDraftSchema.parse({ ...openaiBase, maxOutputTokens: 32 }),
    ).toThrowError();
    expect(() =>
      llmProviderConfigDraftSchema.parse({ ...openaiBase, maxRetries: 99 }),
    ).toThrowError();
  });
});

describe('normalizeBaseUrl', () => {
  it('strips trailing slashes and lowercases the host', () => {
    expect(normalizeBaseUrl('https://API.OpenAI.com/v1/')).toBe('https://api.openai.com/v1');
    expect(normalizeBaseUrl('http://localhost:11434/v1//')).toBe('http://localhost:11434/v1');
  });

  it('removes default ports', () => {
    expect(normalizeBaseUrl('https://api.example.com:443/v1')).toBe('https://api.example.com/v1');
    expect(normalizeBaseUrl('http://api.example.com:80/v1')).toBe('http://api.example.com/v1');
    expect(normalizeBaseUrl('http://api.example.com:8080/v1')).toBe('http://api.example.com:8080/v1');
  });

  it('preserves version paths and bare origins', () => {
    expect(normalizeBaseUrl('http://localhost:11434/v1')).toBe('http://localhost:11434/v1');
    expect(normalizeBaseUrl('https://api.groq.com/openai/v1')).toBe('https://api.groq.com/openai/v1');
    expect(normalizeBaseUrl('https://api.example.com')).toBe('https://api.example.com');
  });

  it('throws InvalidBaseUrlError with a reason for invalid input', () => {
    expect(() => normalizeBaseUrl('not a url')).toThrowError(InvalidBaseUrlError);
    try {
      parseBaseUrl('https://user:pass@host/v1');
    } catch (cause) {
      expect((cause as InvalidBaseUrlError).reason).toContain('credentials');
    }
  });
});

describe('evaluation contracts', () => {
  it('computes the weighted overall score (30/20/30/20)', () => {
    expect(computeOverallScore({ depth: 100, edgeCases: 50, scalability: 100, articulation: 50 })).toBe(80);
    expect(computeOverallScore({ depth: 0, edgeCases: 0, scalability: 0, articulation: 0 })).toBe(0);
  });

  it('rejects pillar scores outside 0-100', () => {
    const base = {
      depthScore: 80,
      edgeCaseScore: 60,
      scalabilityScore: 70,
      articulationScore: 75,
      summary: 'Solid session.',
      strengths: ['Clear capacity math'],
      gaps: [],
    };
    expect(evaluationInputSchema.safeParse(base).success).toBe(true);
    expect(evaluationInputSchema.safeParse({ ...base, depthScore: 120 }).success).toBe(false);
  });

  it('validates gap items with severity and optional related turn', () => {
    const gap = gapItemSchema.parse({
      area: 'Cache stampede analysis',
      severity: 'HIGH',
      observation: 'No single-flight or TTL jitter proposed.',
      recommendation: 'Add request coalescing and per-key TTL jitter.',
      relatedTurnIndex: 4,
    });
    expect(gap.severity).toBe('HIGH');
    expect(() => gapItemSchema.parse({ area: 'x', severity: 'EXTREME', observation: 'a', recommendation: 'b' })).toThrowError();
  });
});

describe('session contracts', () => {
  it('applies session defaults and validates enums', () => {
    const parsed = createInterviewSessionInputSchema.parse({
      track: 'SYSTEM_DESIGN',
      difficulty: 'SENIOR',
      scenarioPrompt: 'Design a rate limiter.',
    });
    expect(parsed.mode).toBe('VOICE');
    expect(parsed.plannedTurns).toBe(8);
    expect(() =>
      createInterviewSessionInputSchema.parse({ track: 'QUANT', difficulty: 'SENIOR', scenarioPrompt: 'x' }),
    ).toThrowError();
  });
});

describe('topic seed contracts', () => {
  it('enforces kebab-case slugs and minimum prompt depth', () => {
    const minimal = {
      slug: 'valid-slug',
      track: 'DATABASES',
      category: 'Transactional Integrity',
      title: 'A valid title here',
      difficulty: 'SENIOR',
      estimatedMinutes: 30,
      description: 'A description long enough to pass the minimum length requirement.',
      prompt: 'x'.repeat(200),
      systemPromptSeed: 'y'.repeat(200),
      probingQuestions: ['Question one is long enough.', 'Question two is long enough.', 'Question three is long enough.', 'Question four is long enough.'],
      evaluationFocus: {
        depth: ['Anchor one', 'Anchor two'],
        edgeCases: ['Anchor one', 'Anchor two'],
        scalability: ['Anchor one', 'Anchor two'],
        articulation: ['Anchor one', 'Anchor two'],
      },
      tags: ['tag-one', 'tag-two'],
      sortOrder: 1,
    };
    expect(topicSeedSchema.safeParse(minimal).success).toBe(true);
    expect(topicSeedSchema.safeParse({ ...minimal, slug: 'Invalid Slug' }).success).toBe(false);
    expect(topicSeedSchema.safeParse({ ...minimal, prompt: 'too short' }).success).toBe(false);
  });
});
