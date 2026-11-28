import { z } from 'zod';
import { difficultySchema, trackSchema } from './enums';

/**
 * TopicBank seed contracts. Every seed row is validated against
 * topicSeedSchema before it touches the database, so the drill library can
 * never drift into malformed content.
 */

export const topicSlugSchema = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'slug must be kebab-case')
  .min(4)
  .max(96);

export const probingQuestionsSchema = z.array(z.string().trim().min(10).max(600)).min(4).max(12);

export const topicEvaluationFocusSchema = z.object({
  depth: z.array(z.string().trim().min(3).max(300)).min(2).max(8),
  edgeCases: z.array(z.string().trim().min(3).max(300)).min(2).max(8),
  scalability: z.array(z.string().trim().min(3).max(300)).min(2).max(8),
  articulation: z.array(z.string().trim().min(3).max(300)).min(2).max(8),
});
export type TopicEvaluationFocus = z.infer<typeof topicEvaluationFocusSchema>;

export const topicSeedSchema = z.object({
  slug: topicSlugSchema,
  track: trackSchema,
  category: z.string().trim().min(2).max(64),
  title: z.string().trim().min(4).max(120),
  difficulty: difficultySchema,
  estimatedMinutes: z.number().int().min(5).max(180),
  description: z.string().trim().min(20).max(1000),
  /** Candidate-facing scenario briefing. */
  prompt: z.string().trim().min(200).max(8000),
  /** Interviewer behavior contract handed to the LLM in Phase 2. */
  systemPromptSeed: z.string().trim().min(200).max(8000),
  probingQuestions: probingQuestionsSchema,
  evaluationFocus: topicEvaluationFocusSchema,
  tags: z.array(z.string().trim().min(2).max(32)).min(2).max(12),
  sortOrder: z.number().int().min(0).max(10_000),
});
export type TopicSeed = z.infer<typeof topicSeedSchema>;
