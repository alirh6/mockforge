import { z } from 'zod';
import { difficultySchema, sessionModeSchema, trackSchema, turnRoleSchema } from './enums';
import { tokenUsageSchema } from './evaluation';

/** Structured metrics captured per turn (voice timing, token accounting). */

export const audioMetricsSchema = z.object({
  durationMs: z.number().int().min(0).max(3_600_000),
  wordsPerMinute: z.number().min(0).max(400).optional(),
  fillerWordCount: z.number().int().min(0).max(10_000).optional(),
});
export type AudioMetrics = z.infer<typeof audioMetricsSchema>;

export const turnPayloadSchema = z.object({
  tokenUsage: tokenUsageSchema.optional(),
  audioMetrics: audioMetricsSchema.optional(),
  /** True when token counts are estimates, not provider-reported usage. */
  usageEstimated: z.boolean().optional(),
  model: z.string().max(128).optional(),
  finishReason: z.string().max(64).optional(),
});
export type TurnPayload = z.infer<typeof turnPayloadSchema>;

/** Session-level token aggregate, recomputed from turns after each write. */
export const sessionTokenUsageSchema = z.object({
  promptTokens: z.number().int().min(0),
  completionTokens: z.number().int().min(0),
  assistantTurns: z.number().int().min(0),
});
export type SessionTokenUsage = z.infer<typeof sessionTokenUsageSchema>;

export const sessionMetaSchema = z.object({
  tokenUsage: sessionTokenUsageSchema.optional(),
});
export type SessionMeta = z.infer<typeof sessionMetaSchema>;

/** Input for opening an interview session. */
export const createInterviewSessionInputSchema = z.object({
  topicId: z.string().cuid().optional(),
  track: trackSchema,
  difficulty: difficultySchema,
  mode: sessionModeSchema.default('VOICE'),
  /** Immutable snapshot of the drill prompt the session was started from. */
  scenarioPrompt: z.string().trim().min(1).max(20_000),
  plannedTurns: z.number().int().min(1).max(64).default(8),
  llmConfigId: z.string().cuid().optional(),
});
export type CreateInterviewSessionInput = z.infer<typeof createInterviewSessionInputSchema>;

/** Input for appending one dialogue turn to a session. */
export const appendTurnInputSchema = z.object({
  role: turnRoleSchema,
  transcript: z.string().max(100_000),
  durationMs: z.number().int().min(0).max(3_600_000).optional(),
  payload: turnPayloadSchema.optional(),
});
export type AppendTurnInput = z.infer<typeof appendTurnInputSchema>;
