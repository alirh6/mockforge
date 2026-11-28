import { z } from 'zod';
import { gapSeveritySchema, PILLARS, PILLAR_WEIGHTS, type Pillar } from './enums';

/**
 * Four-pillar grading contracts. Each pillar is scored 0-100; the single
 * session score is the weighted average defined by PILLAR_WEIGHTS.
 */

export const PILLAR_SCORE_MIN = 0;
export const PILLAR_SCORE_MAX = 100;

export const pillarScoreSchema = z.number().min(PILLAR_SCORE_MIN).max(PILLAR_SCORE_MAX);

export const gapItemSchema = z.object({
  area: z.string().trim().min(1).max(80),
  severity: gapSeveritySchema,
  observation: z.string().trim().min(1).max(2000),
  recommendation: z.string().trim().min(1).max(2000),
  relatedTurnIndex: z.number().int().min(0).optional(),
});
export type GapItem = z.infer<typeof gapItemSchema>;

export const tokenUsageSchema = z.object({
  promptTokens: z.number().int().min(0),
  completionTokens: z.number().int().min(0),
});
export type TokenUsage = z.infer<typeof tokenUsageSchema>;

export const evaluationInputSchema = z.object({
  depthScore: pillarScoreSchema,
  edgeCaseScore: pillarScoreSchema,
  scalabilityScore: pillarScoreSchema,
  articulationScore: pillarScoreSchema,
  summary: z.string().trim().min(1).max(8000),
  strengths: z.array(z.string().trim().min(1).max(500)).min(1).max(20),
  gaps: z.array(gapItemSchema).max(30),
  mermaidCode: z.string().min(1).max(30_000).optional(),
  modelUsed: z.string().trim().min(1).max(128).optional(),
  tokenUsage: tokenUsageSchema.optional(),
});
export type EvaluationInput = z.infer<typeof evaluationInputSchema>;

export type PillarScores = Record<Pillar, number>;

/** Collapses the four pillar scores into the session total, rounded to 2 decimals. */
export function computeOverallScore(scores: PillarScores): number {
  const weighted = PILLARS.reduce((total, pillar) => total + scores[pillar] * PILLAR_WEIGHTS[pillar], 0);
  return Math.round(weighted * 100) / 100;
}

/**
 * Phase 4 — structured evaluation contract. The evaluation LLM must respond
 * with EXACTLY this JSON shape; responses are parsed and validated against
 * `evaluationResultSchema` before anything touches the database.
 *
 * `overallScore` is accepted from the model but the persisted session total is
 * recomputed server-side from the rubric scores with `computeOverallScore`
 * (weights: depth .30 / edge cases .20 / scalability .30 / articulation .20).
 */

export const rubricScoreSchema = z.number().min(0).max(100);

export const rubricScoresSchema = z.object({
  technicalDepth: rubricScoreSchema,
  scalability: rubricScoreSchema,
  edgeCases: rubricScoreSchema,
  communication: rubricScoreSchema,
});
export type RubricScores = z.infer<typeof rubricScoresSchema>;

export const evaluationResultSchema = z.object({
  overallScore: rubricScoreSchema,
  rubricScores: rubricScoresSchema,
  summary: z.string().trim().min(1).max(4000),
  strengths: z.array(z.string().trim().min(1).max(500)).min(1).max(10),
  weaknesses: z.array(z.string().trim().min(1).max(500)).max(10),
  actionableTakeaways: z.array(z.string().trim().min(1).max(500)).min(1).max(10),
});
export type EvaluationResult = z.infer<typeof evaluationResultSchema>;
