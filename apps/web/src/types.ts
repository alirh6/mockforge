import type { Difficulty, LlmProviderId, Track } from '@mockforge/contracts';

/** Client-side view models mirroring the Fastify API responses. */

export interface TopicSummary {
  id: string;
  slug: string;
  track: Track;
  category: string;
  title: string;
  difficulty: Difficulty;
  estimatedMinutes: number;
  description: string;
  tags: string[];
}

export interface SessionTopicRef {
  id: string;
  slug: string;
  title: string;
}

export interface TurnPayloadView {
  tokenUsage?: { promptTokens: number; completionTokens: number };
  usageEstimated?: boolean;
  model?: string;
  finishReason?: string;
}

export interface TurnView {
  id: string;
  turnIndex: number;
  role: 'USER' | 'ASSISTANT' | 'SYSTEM';
  transcript: string;
  phase: string | null;
  payload: TurnPayloadView | null;
  createdAt: string;
}

export interface SessionTokenUsage {
  promptTokens: number;
  completionTokens: number;
  assistantTurns: number;
}

export interface SessionSummary {
  id: string;
  track: Track;
  difficulty: Difficulty;
  mode: string;
  status: string;
  phase: string;
  topic: SessionTopicRef | null;
  plannedTurns: number;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  totalScore: number | null;
  turnCount: number;
  createdAt: string;
}

export interface SessionDetail extends Omit<SessionSummary, 'turnCount'> {
  scenarioPrompt: string;
  meta: { tokenUsage?: SessionTokenUsage };
  turns: TurnView[];
}

export interface FinishSessionResponse extends SessionDetail {
  evaluationStatus: 'COMPLETED' | 'FAILED' | 'SKIPPED' | null;
  evaluationScore: number | null;
}

export interface LlmConfigView {
  id: string;
  label: string;
  provider: LlmProviderId;
  baseUrl: string;
  model: string;
  temperature: number;
  topP: number;
  maxOutputTokens: number;
  requestTimeoutMs: number;
  maxRetries: number;
  isDefault: boolean;
  apiKeyHint: string | null;
  hasApiKey: boolean;
  lastValidatedAt: string | null;
  lastValidationStatus: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProbeResult {
  status: string;
  httpStatus: number | null;
  latencyMs: number;
  attempts: number;
  modelsSample: string[];
  detail: string | null;
}
