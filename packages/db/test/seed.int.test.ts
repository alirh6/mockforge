import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { probingQuestionsSchema, topicEvaluationFocusSchema, TRACKS } from '@mockforge/contracts';
import { z } from 'zod';
import { PREFERENCES_SINGLETON_ID } from '../src/index';
import { cleanDatabase, prepareTestClient } from '../src/testing';
import { seedAll } from '../prisma/seed-run';
import { TOPIC_SEEDS } from '../prisma/seed-data/topics';

let prisma: Awaited<ReturnType<typeof prepareTestClient>>;

beforeAll(async () => {
  prisma = await prepareTestClient();
});

beforeEach(async () => {
  await cleanDatabase(prisma);
});

describe('seedAll', () => {
  it('seeds the preferences singleton and all topics', async () => {
    const report = await seedAll(prisma);
    expect(report.preferencesId).toBe(PREFERENCES_SINGLETON_ID);
    expect(report.topicsUpserted).toBe(TOPIC_SEEDS.length);
    expect(await prisma.topicBank.count()).toBe(TOPIC_SEEDS.length);
    expect(await prisma.userPreferences.count()).toBe(1);
  });

  it('is idempotent: re-running refreshes without duplicating', async () => {
    await seedAll(prisma);
    const firstCount = await prisma.topicBank.count();
    const report = await seedAll(prisma);
    expect(firstCount).toBe(TOPIC_SEEDS.length);
    expect(report.topicsUpserted).toBe(TOPIC_SEEDS.length);
    expect(await prisma.topicBank.count()).toBe(TOPIC_SEEDS.length);
  });

  it('covers the required Phase 1 drill areas', async () => {
    await seedAll(prisma);
    const slugs = (await prisma.topicBank.findMany({ select: { slug: true } })).map((row) => row.slug);
    const required = [
      'high-throughput-url-shortener', // 20k+ req/s system design
      'nodejs-memory-leak-forensics', // Node.js memory leaks
      'distributed-locking-leases', // distributed locking
      'db-isolation-anomalies', // database isolation anomalies
      'linux-epoll-c10k-sockets', // epoll/sockets
      'nodejs-event-loop-starvation', // V8/event loop
      'db-indexing-query-tuning', // indexing
    ];
    for (const slug of required) {
      expect(slugs, `missing required topic: ${slug}`).toContain(slug);
    }
    expect(slugs.length).toBeGreaterThanOrEqual(6);
  });

  it('stores valid JSON payloads that round-trip through contracts schemas', async () => {
    await seedAll(prisma);
    const topics = await prisma.topicBank.findMany();
    expect(topics.length).toBeGreaterThan(0);

    for (const topic of topics) {
      const questions = z.array(z.string()).parse(JSON.parse(topic.probingQuestionsJson));
      expect(probingQuestionsSchema.safeParse(questions).success).toBe(true);

      const focus = topicEvaluationFocusSchema.parse(JSON.parse(topic.evaluationFocusJson));
      expect(focus.depth.length).toBeGreaterThanOrEqual(2);
      expect(focus.edgeCases.length).toBeGreaterThanOrEqual(2);
      expect(focus.scalability.length).toBeGreaterThanOrEqual(2);
      expect(focus.articulation.length).toBeGreaterThanOrEqual(2);

      const tags = z.array(z.string()).parse(JSON.parse(topic.tagsJson));
      expect(tags.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('distributes topics across all four tracks with rubric-ready metadata', async () => {
    const report = await seedAll(prisma);
    for (const track of TRACKS) {
      expect(report.topicsByTrack[track], `no topics seeded for track ${track}`).toBeGreaterThan(0);
    }
    const seniorPlus = await prisma.topicBank.count({
      where: { difficulty: { in: ['SENIOR', 'STAFF'] } },
    });
    expect(seniorPlus).toBe(TOPIC_SEEDS.length);
  });
});
