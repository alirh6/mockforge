import { Prisma } from '@prisma/client';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { tokenUsageSchema, type TokenUsage } from '@mockforge/contracts';
import { JsonFieldError, PREFERENCES_SINGLETON_ID, ensureDefaultPreferences, parseJsonField } from '../src/index';
import { cleanDatabase, prepareTestClient } from '../src/testing';

let prisma: Awaited<ReturnType<typeof prepareTestClient>>;

beforeAll(async () => {
  prisma = await prepareTestClient();
});

beforeEach(async () => {
  await cleanDatabase(prisma);
  await ensureDefaultPreferences(prisma);
});

interface Fixture {
  preferencesId: string;
  llmConfigId: string;
  topicId: string;
  sessionId: string;
}

async function seedFixture(): Promise<Fixture> {
  const preferences = await ensureDefaultPreferences(prisma);
  const config = await prisma.llmConfig.create({
    data: {
      preferencesId: preferences.id,
      label: 'Primary',
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
    },
  });
  const topic = await prisma.topicBank.create({
    data: {
      slug: 'fixture-topic',
      track: 'SYSTEM_DESIGN',
      category: 'Fixtures',
      title: 'Fixture topic',
      difficulty: 'SENIOR',
      estimatedMinutes: 30,
      description: 'Fixture topic description.',
      prompt: 'Fixture prompt.',
      systemPromptSeed: 'Fixture system prompt.',
      probingQuestionsJson: JSON.stringify(['q1', 'q2']),
      evaluationFocusJson: JSON.stringify({ depth: [], edgeCases: [], scalability: [], articulation: [] }),
      tagsJson: JSON.stringify(['fixture']),
      sortOrder: 0,
    },
  });
  const session = await prisma.interviewSession.create({
    data: {
      preferencesId: preferences.id,
      llmConfigId: config.id,
      topicId: topic.id,
      track: 'SYSTEM_DESIGN',
      difficulty: 'SENIOR',
      status: 'IN_PROGRESS',
      scenarioPrompt: 'Design a URL shortener.',
    },
  });
  return { preferencesId: preferences.id, llmConfigId: config.id, topicId: topic.id, sessionId: session.id };
}

describe('relational integrity', () => {
  it('creates the full graph with navigable relations', async () => {
    const fixture = await seedFixture();
    await prisma.turn.createMany({
      data: [0, 1, 2].map((turnIndex) => ({
        sessionId: fixture.sessionId,
        turnIndex,
        role: turnIndex % 2 === 0 ? 'ASSISTANT' : 'USER',
        transcript: `turn ${turnIndex}`,
        durationMs: 4_000 + turnIndex,
        payloadJson: JSON.stringify({ tokenUsage: { promptTokens: 100, completionTokens: 50 } }),
      })),
    });
    const evaluation = await prisma.evaluation.create({
      data: {
        sessionId: fixture.sessionId,
        depthScore: 82.5,
        edgeCaseScore: 64,
        scalabilityScore: 71.25,
        articulationScore: 88,
        overallScore: 76.16,
        summary: 'Strong on scalability, weak on edge cases.',
        strengthsJson: JSON.stringify(['Capacity math']),
        gapsJson: JSON.stringify([
          { area: 'Hot keys', severity: 'HIGH', observation: 'No stampede plan.', recommendation: 'Add coalescing.' },
        ]),
        mermaidCode: 'graph TD; A-->B;',
        modelUsed: 'gpt-4o-mini',
        promptTokens: 1200,
        completionTokens: 800,
      },
    });

    const loaded = await prisma.interviewSession.findUnique({
      where: { id: fixture.sessionId },
      include: { turns: { orderBy: { turnIndex: 'asc' } }, evaluation: true, topic: true, llmConfig: true },
    });
    expect(loaded).not.toBeNull();
    expect(loaded?.turns).toHaveLength(3);
    expect(loaded?.evaluation?.id).toBe(evaluation.id);
    expect(loaded?.topic?.slug).toBe('fixture-topic');
    expect(loaded?.llmConfig?.label).toBe('Primary');
    expect(loaded?.evaluation?.depthScore).toBeCloseTo(82.5);
  });

  it('enforces uniqueness of (sessionId, turnIndex) with P2002', async () => {
    const fixture = await seedFixture();
    const data = { sessionId: fixture.sessionId, turnIndex: 0, role: 'USER' };
    await prisma.turn.create({ data });
    await expect(prisma.turn.create({ data })).rejects.toMatchObject({
      code: 'P2002',
    } satisfies Partial<Prisma.PrismaClientKnownRequestError>);
  });

  it('enforces one evaluation per session (1:1) with P2002', async () => {
    const fixture = await seedFixture();
    const base = {
      sessionId: fixture.sessionId,
      depthScore: 50,
      edgeCaseScore: 50,
      scalabilityScore: 50,
      articulationScore: 50,
      overallScore: 50,
      summary: 'First',
      strengthsJson: JSON.stringify(['a']),
      gapsJson: JSON.stringify([]),
    };
    await prisma.evaluation.create({ data: base });
    await expect(prisma.evaluation.create({ data: { ...base, summary: 'Second' } })).rejects.toMatchObject({
      code: 'P2002',
    } satisfies Partial<Prisma.PrismaClientKnownRequestError>);
  });

  it('rejects turns referencing a missing session with P2003 (FK enforcement)', async () => {
    await expect(
      prisma.turn.create({ data: { sessionId: 'does-not-exist', turnIndex: 0, role: 'USER' } }),
    ).rejects.toMatchObject({
      code: 'P2003',
    } satisfies Partial<Prisma.PrismaClientKnownRequestError>);
  });

  it('enforces unique (preferencesId, label) on LLM configs', async () => {
    const fixture = await seedFixture();
    await expect(
      prisma.llmConfig.create({
        data: {
          preferencesId: fixture.preferencesId,
          label: 'Primary',
          provider: 'groq',
          baseUrl: 'https://api.groq.com/openai/v1',
          model: 'llama-3.3-70b-versatile',
        },
      }),
    ).rejects.toMatchObject({ code: 'P2002' } satisfies Partial<Prisma.PrismaClientKnownRequestError>);
  });

  it('cascades turns and evaluations when a session is deleted', async () => {
    const fixture = await seedFixture();
    await prisma.turn.create({ data: { sessionId: fixture.sessionId, turnIndex: 0, role: 'USER' } });
    await prisma.evaluation.create({
      data: {
        sessionId: fixture.sessionId,
        depthScore: 50,
        edgeCaseScore: 50,
        scalabilityScore: 50,
        articulationScore: 50,
        overallScore: 50,
        summary: 's',
        strengthsJson: '["a"]',
        gapsJson: '[]',
      },
    });

    await prisma.interviewSession.delete({ where: { id: fixture.sessionId } });
    expect(await prisma.turn.count({ where: { sessionId: fixture.sessionId } })).toBe(0);
    expect(await prisma.evaluation.count({ where: { sessionId: fixture.sessionId } })).toBe(0);
  });

  it('sets llmConfigId and topicId to null when their parents are deleted', async () => {
    const fixture = await seedFixture();
    await prisma.llmConfig.delete({ where: { id: fixture.llmConfigId } });
    await prisma.topicBank.delete({ where: { id: fixture.topicId } });
    const session = await prisma.interviewSession.findUnique({ where: { id: fixture.sessionId } });
    expect(session?.llmConfigId).toBeNull();
    expect(session?.topicId).toBeNull();
  });

  it('deep-cascades from preferences down to turns', async () => {
    const fixture = await seedFixture();
    await prisma.turn.create({ data: { sessionId: fixture.sessionId, turnIndex: 0, role: 'ASSISTANT' } });
    await prisma.userPreferences.delete({ where: { id: fixture.preferencesId } });
    expect(await prisma.interviewSession.count()).toBe(0);
    expect(await prisma.turn.count()).toBe(0);
    expect(await prisma.llmConfig.count()).toBe(0);
  });
});

describe('JSON codecs', () => {
  it('parses and validates a token-usage payload', () => {
    const raw = JSON.stringify({ promptTokens: 120, completionTokens: 40 });
    const parsed = parseJsonField<TokenUsage>('payloadJson', raw, tokenUsageSchema);
    expect(parsed).toEqual({ promptTokens: 120, completionTokens: 40 });
  });

  it('maps null and empty columns to null', () => {
    expect(parseJsonField('payloadJson', null, tokenUsageSchema)).toBeNull();
    expect(parseJsonField('payloadJson', '', tokenUsageSchema)).toBeNull();
  });

  it('throws JsonFieldError for malformed JSON', () => {
    expect(() => parseJsonField('payloadJson', '{not-json', tokenUsageSchema)).toThrowError(JsonFieldError);
  });

  it('throws JsonFieldError for JSON that fails schema validation', () => {
    const bad = JSON.stringify({ promptTokens: -5, completionTokens: 0 });
    try {
      parseJsonField('payloadJson', bad, tokenUsageSchema);
      expect.unreachable('expected JsonFieldError');
    } catch (cause) {
      expect(cause).toBeInstanceOf(JsonFieldError);
      expect((cause as JsonFieldError).message).toContain('payloadJson');
    }
  });

  it('exposes the singleton preferences id', () => {
    expect(PREFERENCES_SINGLETON_ID).toBe('prefs_singleton');
  });
});
