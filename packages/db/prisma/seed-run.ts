import { topicSeedSchema, type Track } from '@mockforge/contracts';
import type { PrismaClient } from '@prisma/client';
import { ensureDefaultPreferences } from '../src/preferences';
import { TOPIC_SEEDS } from './seed-data/topics';

export interface SeedReport {
  preferencesId: string;
  topicsUpserted: number;
  topicsByTrack: Record<Track, number>;
}

/**
 * Idempotent seeding: preferences singleton (upsert) + topic bank (upsert by
 * slug). Safe to run repeatedly; re-runs refresh content in place.
 */
export async function seedAll(client: PrismaClient): Promise<SeedReport> {
  const preferences = await ensureDefaultPreferences(client);

  const topicsByTrack = Object.create(null) as Record<Track, number>;
  let topicsUpserted = 0;

  for (const [order, rawTopic] of TOPIC_SEEDS.entries()) {
    const parsed = topicSeedSchema.safeParse(rawTopic);
    if (!parsed.success) {
      const summary = parsed.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ');
      throw new Error(`Seed topic '${rawTopic.slug}' failed schema validation: ${summary}`);
    }
    const topic = parsed.data;
    const data = {
      slug: topic.slug,
      track: topic.track,
      category: topic.category,
      title: topic.title,
      difficulty: topic.difficulty,
      estimatedMinutes: topic.estimatedMinutes,
      description: topic.description,
      prompt: topic.prompt,
      systemPromptSeed: topic.systemPromptSeed,
      probingQuestionsJson: JSON.stringify(topic.probingQuestions),
      evaluationFocusJson: JSON.stringify(topic.evaluationFocus),
      tagsJson: JSON.stringify(topic.tags),
      sortOrder: topic.sortOrder,
    };
    await client.topicBank.upsert({
      where: { slug: topic.slug },
      update: data,
      create: data,
    });
    topicsUpserted += 1;
    topicsByTrack[topic.track] = (topicsByTrack[topic.track] ?? 0) + 1;
  }

  return { preferencesId: preferences.id, topicsUpserted, topicsByTrack };
}
