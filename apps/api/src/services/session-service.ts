import {
  composeInterviewSystemPrompt,
  GENERIC_DRILL_SEED,
  MAX_HISTORY_TURNS,
  type ChatMessage,
  type TokenUsageRecord,
} from '@mockforge/llm';
import {
  createInterviewSessionInputSchema,
  difficultySchema,
  interviewPhaseSchema,
  phaseHistorySchema,
  sessionMetaSchema,
  trackSchema,
  turnPayloadSchema,
  type Difficulty,
  type InterviewPhase,
  type PhaseHistoryEntry,
  type SessionMode,
  type Track,
} from '@mockforge/contracts';
import { parseJsonField } from '@mockforge/db';
import type { InterviewSession, TopicBank, Turn } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { conflictError, notFoundError, validationError } from '../errors';
import { parseBoundary } from '../lib/validate';
import type { SessionRepository } from '../repositories/session-repository';
import type { TopicRepository } from '../repositories/topic-repository';
import { asInterviewPhase, decideNextPhase } from './interview-state-machine';
import { assembleInterviewContext } from './context-assembler';
import { sanitizeTranscript } from '../lib/sanitize';
import type { TopicDetailView } from './topic-service';

export interface SessionServiceDeps {
  sessions: SessionRepository;
  topics: TopicRepository;
  prisma: PrismaClient;
}

const createSessionBodySchema = z.object({
  topicSlug: z.string().trim().min(1).max(96).optional(),
  topicId: z.string().cuid().optional(),
  scenarioPrompt: z.string().trim().min(1).max(20_000).optional(),
  track: trackSchema.optional(),
  difficulty: difficultySchema.optional(),
  mode: z.enum(['VOICE', 'TEXT']).optional(),
  plannedTurns: z.number().int().min(1).max(64).optional(),
  llmConfigId: z.string().cuid().optional(),
});

const chatMessageBodySchema = z.object({
  message: z.string().max(100_000).optional(),
});

const finishSessionBodySchema = z.object({
  status: z.enum(['COMPLETED', 'ABORTED', 'FAILED']),
});

export interface TurnView {
  id: string;
  turnIndex: number;
  role: 'USER' | 'ASSISTANT' | 'SYSTEM';
  transcript: string;
  durationMs: number | null;
  phase: string | null;
  payload: ReturnType<typeof turnPayloadSchema.parse> | null;
  createdAt: Date;
}

export interface SessionView {
  id: string;
  track: Track;
  difficulty: Difficulty;
  mode: SessionMode;
  status: string;
  phase: InterviewPhase;
  phaseHistory: PhaseHistoryEntry[];
  topic: { id: string; slug: string; title: string } | null;
  scenarioPrompt: string;
  plannedTurns: number;
  startedAt: Date | null;
  completedAt: Date | null;
  durationMs: number | null;
  totalScore: number | null;
  meta: ReturnType<typeof sessionMetaSchema.parse>;
  turns: TurnView[];
  createdAt: Date;
}

function toTurnView(row: Turn): TurnView {
  return {
    id: row.id,
    turnIndex: row.turnIndex,
    role: row.role as TurnView['role'],
    transcript: row.transcript,
    durationMs: row.durationMs,
    phase: row.phase,
    payload: parseJsonField('payloadJson', row.payloadJson, turnPayloadSchema),
    createdAt: row.createdAt,
  };
}

type SessionRowLike = InterviewSession & {
  topic: { id: string; slug: string; title: string } | null;
  turns?: Turn[];
};

function toSessionView(row: SessionRowLike): SessionView {
  return {
    id: row.id,
    track: row.track as Track,
    difficulty: row.difficulty as Difficulty,
    mode: row.mode as SessionMode,
    status: row.status,
    phase: asInterviewPhase(row.phase),
    phaseHistory: parseJsonField('phaseHistoryJson', row.phaseHistoryJson, phaseHistorySchema) ?? [
      { phase: asInterviewPhase(row.phase), atTurn: 0, reason: 'session-created' },
    ],
    topic: row.topic !== null ? { id: row.topic.id, slug: row.topic.slug, title: row.topic.title } : null,
    scenarioPrompt: row.scenarioPrompt,
    plannedTurns: row.plannedTurns,
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    durationMs: row.durationMs,
    totalScore: row.totalScore,
    meta: parseJsonField('sessionMetaJson', row.sessionMetaJson, sessionMetaSchema) ?? {},
    turns: row.turns !== undefined ? row.turns.map(toTurnView) : [],
    createdAt: row.createdAt,
  };
}

export class SessionService {
  private readonly deps: SessionServiceDeps;

  constructor(deps: SessionServiceDeps) {
    this.deps = deps;
  }

  async createSession(rawBody: unknown): Promise<SessionView> {
    const body = parseBoundary(createSessionBodySchema, rawBody);
    if (body.topicSlug === undefined && body.topicId === undefined && body.scenarioPrompt === undefined) {
      throw validationError('Provide topicSlug, topicId or scenarioPrompt for the drill.');
    }

    let topic: TopicBank | null = null;
    if (body.topicSlug !== undefined) {
      topic = await this.deps.topics.bySlug(body.topicSlug);
      if (topic === null) {
        throw notFoundError(`Topic '${body.topicSlug}'`);
      }
    } else if (body.topicId !== undefined) {
      topic = await this.deps.topics.byId(body.topicId);
      if (topic === null) {
        throw notFoundError('Topic');
      }
    }

    const scenarioPrompt = topic !== null ? topic.prompt : body.scenarioPrompt;
    const track = body.track ?? topic?.track;
    const difficulty = body.difficulty ?? topic?.difficulty;
    if (scenarioPrompt === undefined || scenarioPrompt.length === 0) {
      throw validationError('scenarioPrompt is required for custom drills.');
    }
    if (track === undefined || difficulty === undefined) {
      throw validationError('track and difficulty are required for custom drills.');
    }

    await this.deps.sessions.ensurePreferences();

    const input = createInterviewSessionInputSchema.parse({
      ...(topic !== null ? { topicId: topic.id } : {}),
      track,
      difficulty,
      mode: body.mode,
      scenarioPrompt,
      plannedTurns: body.plannedTurns,
      ...(body.llmConfigId !== undefined ? { llmConfigId: body.llmConfigId } : {}),
    });

    const created = await this.deps.sessions.create({
      preferencesId: 'prefs_singleton',
      llmConfigId: input.llmConfigId ?? null,
      topicId: input.topicId ?? null,
      track: input.track,
      difficulty: input.difficulty,
      mode: input.mode,
      phase: 'CLARIFICATION',
      phaseHistoryJson: JSON.stringify([{ phase: 'CLARIFICATION', atTurn: 0, reason: 'session-created' }]),
      scenarioPrompt: input.scenarioPrompt,
      plannedTurns: input.plannedTurns,
    });
    const full = await this.deps.sessions.byId(created.id);
    if (full === null) {
      throw new Error('session vanished immediately after creation');
    }
    return toSessionView(full);
  }

  async listSessions(): Promise<Array<SessionView & { turnCount: number }>> {
    const rows = await this.deps.sessions.list('prefs_singleton');
    return rows.map((row) => ({
      ...toSessionView({ ...row, turns: [] }),
      turnCount: row._count.turns,
    }));
  }

  async getSession(id: string): Promise<SessionView> {
    const row = await this.deps.sessions.byId(id);
    if (row === null) {
      throw notFoundError('Interview session');
    }
    return toSessionView(row);
  }
  async appendUserTurn(sessionId: string, rawBody: unknown): Promise<TurnView> {
    const body = parseBoundary(z.object({ message: z.string().trim().min(1).max(100_000) }), rawBody);
    const sanitizedMessage = sanitizeTranscript(body.message);
    const session = await this.deps.sessions.byId(sessionId);
    if (session === null) {
      throw notFoundError('Interview session');
    }
    if (session.status !== 'CREATED' && session.status !== 'IN_PROGRESS') {
      throw conflictError(`Session is ${session.status}; no further turns can be appended.`);
    }

    // FSM transition decision for this candidate answer (phase persisted on
    // the turn row + session entity, with an audit-trail entry on change).
    const currentPhase = asInterviewPhase(session.phase);
    const decision = decideNextPhase({
      currentPhase,
      candidateTurnsInPhase: await this.deps.sessions.countTurns(sessionId, { role: 'USER', phase: currentPhase }),
      totalCandidateTurns: await this.deps.sessions.countTurns(sessionId, { role: 'USER' }),
      plannedTurns: session.plannedTurns,
      latestCandidateTranscript: sanitizedMessage,
    });

    // Atomic: turn creation + phase transition + status change must succeed
    // or fail together — a crash between them would leave an inconsistent turn
    // (phase set on the turn but not on the session, or vice versa).
    const turn = await this.deps.prisma.$transaction(async (tx) => {
      const aggregate = await tx.turn.aggregate({
        where: { sessionId },
        _max: { turnIndex: true },
      });
      const turnIndex = (aggregate._max.turnIndex ?? -1) + 1;
      const created = await tx.turn.create({
        data: {
          sessionId,
          turnIndex,
          role: 'USER',
          transcript: sanitizedMessage,
          phase: decision.nextPhase,
        },
      });
      if (decision.transitioned) {
        const history = parseJsonField('phaseHistoryJson', session.phaseHistoryJson, phaseHistorySchema) ?? [];
        const nextHistory = phaseHistorySchema.parse([
          ...history,
          { phase: decision.nextPhase, atTurn: turnIndex, reason: decision.reason },
        ]);
        await tx.interviewSession.update({
          where: { id: sessionId },
          data: { phase: decision.nextPhase, phaseHistoryJson: JSON.stringify(nextHistory) },
        });
      }
      if (session.status === 'CREATED') {
        await tx.interviewSession.update({
          where: { id: sessionId },
          data: { status: 'IN_PROGRESS', startedAt: new Date() },
        });
      }
      return created;
    });
    return toTurnView(turn);
  }

  /** Persists an assistant turn and refreshes the session token aggregate. */
  async recordAssistantTurn(
    sessionId: string,
    data: { content: string; model: string; finishReason: string; usage: TokenUsageRecord; attempts: number; phase?: string } | null,
  ): Promise<TurnView | null> {
    if (data === null || data.content.length === 0) {
      return null;
    }
    const turnIndex = await this.deps.sessions.nextTurnIndex(sessionId);
    const payload = turnPayloadSchema.parse({
      tokenUsage: { promptTokens: data.usage.promptTokens, completionTokens: data.usage.completionTokens },
      usageEstimated: data.usage.estimated,
      model: data.model,
      finishReason: data.finishReason,
    });
    const turn = await this.deps.sessions.createTurn({
      sessionId,
      turnIndex,
      role: 'ASSISTANT',
      transcript: data.content,
      ...(data.phase !== undefined ? { phase: data.phase } : {}),
      payloadJson: JSON.stringify(payload),
    });
    await this.refreshTokenAggregate(sessionId);
    return toTurnView(turn);
  }

  /** Flags an opening turn as the official session start. */
  async markSessionInProgress(sessionId: string): Promise<void> {
    await this.deps.sessions.markInProgress(sessionId);
  }

  /** Recomputes the session-level token usage from all persisted turns. */  private async refreshTokenAggregate(sessionId: string): Promise<void> {
    const turns = await this.deps.sessions.listTurns(sessionId);
    let promptTokens = 0;
    let completionTokens = 0;
    let assistantTurns = 0;
    for (const turn of turns) {
      if (turn.role !== 'ASSISTANT') {
        continue;
      }
      assistantTurns += 1;
      const payload = parseJsonField('payloadJson', turn.payloadJson, turnPayloadSchema);
      if (payload?.tokenUsage !== undefined && payload.tokenUsage !== null) {
        promptTokens += payload.tokenUsage.promptTokens;
        completionTokens += payload.tokenUsage.completionTokens;
      }
    }
    const meta = sessionMetaSchema.parse({
      tokenUsage: { promptTokens, completionTokens, assistantTurns },
    });
    await this.deps.sessions.updateSessionMeta(sessionId, JSON.stringify(meta));
  }

  async finishSession(sessionId: string, rawBody: unknown): Promise<SessionView> {
    const body = parseBoundary(finishSessionBodySchema, rawBody);
    const session = await this.deps.sessions.byId(sessionId);
    if (session === null) {
      throw notFoundError('Interview session');
    }
    if (session.status === 'COMPLETED' || session.status === 'ABORTED' || session.status === 'FAILED') {
      throw conflictError(`Session is already ${session.status}.`);
    }
    const durationMs = session.startedAt !== null ? Date.now() - session.startedAt.getTime() : null;

    // FSM: completing the interview moves the phase to WRAP_UP (EVALUATED is
    // set by the evaluation pipeline once scoring succeeds).
    if (body.status === 'COMPLETED') {
      const currentPhase = asInterviewPhase(session.phase);
      if (currentPhase !== 'EVALUATED' && currentPhase !== 'WRAP_UP') {
        const history = parseJsonField('phaseHistoryJson', session.phaseHistoryJson, phaseHistorySchema) ?? [];
        const nextHistory = phaseHistorySchema.parse([
          ...history,
          { phase: 'WRAP_UP', atTurn: session.turns.length, reason: 'session-completed' },
        ]);
        await this.deps.sessions.setPhase(sessionId, 'WRAP_UP', JSON.stringify(nextHistory));
      }
    }

    await this.deps.sessions.finish(sessionId, body.status, durationMs);
    return this.getSession(sessionId);
  }

  /**
   * Builds the LLM message list: composed system prompt + truncated history.
   * `topic` is the parsed detail view (title + systemPromptSeed) or null for
   * custom drills.
   */
  buildLlmMessages(session: SessionView, topic: TopicDetailView | null): ChatMessage[] {
    const system = composeInterviewSystemPrompt({
      track: session.track,
      difficulty: session.difficulty,
      topicTitle: topic?.title ?? 'Custom drill',
      topicSystemPromptSeed: topic?.systemPromptSeed ?? GENERIC_DRILL_SEED,
      turnIndex: session.turns.length,
      plannedTurns: session.plannedTurns,
      mode: session.mode,
      phase: session.phase,
    });
    const assembled = assembleInterviewContext({
      systemPrompt: system,
      turns: session.turns
        .filter((turn) => turn.role === 'USER' || turn.role === 'ASSISTANT')
        .map((turn) => ({
          role: turn.role === 'USER' ? ('user' as const) : ('assistant' as const),
          content: turn.transcript,
          phase: turn.phase ?? session.phase,
        })),
    });
    // Some providers (e.g. Gemini's OpenAI compatibility layer) reject
    // conversations that contain only a system message with no user content.
    // When the interview is opening (no candidate turns yet), inject a
    // synthetic user message to trigger the LLM's response.
    if (assembled.messages.length <= 1) {
      assembled.messages.push({ role: 'user', content: '[Please begin the interview now.]' });
    }
    return assembled.messages;
  }

  get chatMessageBodySchema(): typeof chatMessageBodySchema {
    return chatMessageBodySchema;
  }
}
