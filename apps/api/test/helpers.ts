import { randomBytes } from 'node:crypto';
import { SecretBox } from '@mockforge/crypto';
import { ensureDefaultPreferences } from '@mockforge/db';
import { cleanDatabase, prepareTestClient } from '@mockforge/db/testing';
import { seedAll } from '../../../packages/db/prisma/seed-run';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { LlmFetch } from '@mockforge/llm';
import { buildApp } from '../src/app';

export interface TestHarness {
  app: FastifyInstance;
  prisma: PrismaClient;
  secrets: SecretBox;
  /** Swap the LLM transport behavior per test. */
  fetchRef: { current: LlmFetch };
}

/** Wipes all tables and restores the seeded baseline (topics + preferences). */
export async function resetTestData(prisma: PrismaClient): Promise<void> {
  await cleanDatabase(prisma);
  await seedAll(prisma);
  await ensureDefaultPreferences(prisma);
}

export async function createHarness(): Promise<TestHarness> {
  const prisma = await prepareTestClient();
  await cleanDatabase(prisma);
  await seedAll(prisma);
  await ensureDefaultPreferences(prisma);
  const secrets = new SecretBox(randomBytes(32));

  const fetchRef: { current: LlmFetch } = {
    current: () => {
      throw new Error('No LLM transport stub configured for this test.');
    },
  };

  const app = await buildApp({
    prisma,
    secrets,
    fetchImpl: (url, init) => fetchRef.current(url, init),
    sleepImpl: async () => {},
    logger: false,
  });

  return { app, prisma, secrets, fetchRef };
}

export function sseResponse(parts: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) {
        controller.enqueue(encoder.encode(part));
      }
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

export const deltaChunk = (text: string): string =>
  `data: ${JSON.stringify({ model: 'stub-model', choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n`;

export function doneChunks(usage?: { prompt_tokens: number; completion_tokens: number }): string[] {
  return [
    deltaChunk('Let us begin. '),
    deltaChunk('State your assumptions.'),
    `data: ${JSON.stringify({
      model: 'stub-model',
      choices: [{ delta: {}, finish_reason: 'stop' }],
      ...(usage !== undefined ? { usage } : {}),
    })}\n\n`,
    'data: [DONE]\n\n',
  ];
}

export function parseSseEvents(payload: string): Array<Record<string, unknown>> {
  return payload
    .split('\n\n')
    .filter((block) => block.startsWith('data:'))
    .map((block) => JSON.parse(block.slice(5).trim()) as Record<string, unknown>);
}

export interface CreatedSession {
  id: string;
  status: string;
}

export async function createSessionViaApi(
  app: FastifyInstance,
  body: Record<string, unknown> = { topicSlug: 'high-throughput-url-shortener' },
): Promise<CreatedSession> {
  const response = await app.inject({ method: 'POST', url: '/api/sessions', payload: body });
  if (response.statusCode !== 201) {
    throw new Error(`session creation failed: ${response.statusCode} ${response.payload}`);
  }
  return response.json() as CreatedSession;
}
