import {
  topicEvaluationFocusSchema,
  type Difficulty,
  type TopicEvaluationFocus,
  type Track,
} from '@mockforge/contracts';
import { parseJsonField } from '@mockforge/db';
import type { TopicBank } from '@prisma/client';
import { z } from 'zod';
import type { TopicFilter, TopicRepository } from '../repositories/topic-repository';

/**
 * Topic read service: maps raw TopicBank rows (JSON-in-TEXT columns) into
 * parsed, client-safe view models. This is the API contract for the web
 * client — returning raw rows here caused Finding A/B (client render crash on
 * `topic.tags.slice` with `tags` undefined).
 */

export interface TopicView {
  id: string;
  slug: string;
  track: Track;
  category: string;
  title: string;
  difficulty: Difficulty;
  estimatedMinutes: number;
  description: string;
  prompt: string;
  probingQuestions: string[];
  evaluationFocus: TopicEvaluationFocus;
  tags: string[];
}

/** Detail shape (server + internal use): adds the interviewer prompt seed. */
export interface TopicDetailView extends TopicView {
  systemPromptSeed: string;
}

export function toTopicView(row: TopicBank): TopicView {
  const probingQuestions = parseJsonField('probingQuestionsJson', row.probingQuestionsJson, z.array(z.string()));
  const evaluationFocus = parseJsonField('evaluationFocusJson', row.evaluationFocusJson, topicEvaluationFocusSchema);
  const tags = parseJsonField('tagsJson', row.tagsJson, z.array(z.string()));
  return {
    id: row.id,
    slug: row.slug,
    track: row.track as Track,
    category: row.category,
    title: row.title,
    difficulty: row.difficulty as Difficulty,
    estimatedMinutes: row.estimatedMinutes,
    description: row.description,
    prompt: row.prompt,
    probingQuestions: probingQuestions ?? [],
    evaluationFocus: evaluationFocus ?? { depth: [], edgeCases: [], scalability: [], articulation: [] },
    tags: tags ?? [],
  };
}

function toTopicDetailView(row: TopicBank): TopicDetailView {
  return { ...toTopicView(row), systemPromptSeed: row.systemPromptSeed };
}

export class TopicService {
  private readonly topics: TopicRepository;

  constructor(topics: TopicRepository) {
    this.topics = topics;
  }

  async list(filter: TopicFilter = {}): Promise<TopicView[]> {
    const rows = await this.topics.list(filter);
    return rows.map(toTopicView);
  }

  async bySlug(slug: string): Promise<TopicView | null> {
    const row = await this.topics.bySlug(slug);
    return row !== null ? toTopicView(row) : null;
  }

  async byId(id: string): Promise<TopicDetailView | null> {
    const row = await this.topics.byId(id);
    return row !== null ? toTopicDetailView(row) : null;
  }
}
