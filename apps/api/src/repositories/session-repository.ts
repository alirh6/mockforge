import { ensureDefaultPreferences } from '@mockforge/db';
import type { PrismaClient } from '@prisma/client';

export interface CreateSessionData {
  preferencesId: string;
  llmConfigId: string | null;
  topicId: string | null;
  track: string;
  difficulty: string;
  mode: string;
  phase: string;
  phaseHistoryJson: string;
  scenarioPrompt: string;
  plannedTurns: number;
}

/** Persistence boundary for interview sessions and their turns. */
export class SessionRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  create(data: CreateSessionData) {
    return this.prisma.interviewSession.create({ data });
  }

  /** Guarantees the singleton preferences row exists before FK-bound writes. */
  ensurePreferences() {
    return ensureDefaultPreferences(this.prisma);
  }

  list(preferencesId: string) {
    return this.prisma.interviewSession.findMany({
      where: { preferencesId },
      orderBy: [{ createdAt: 'desc' }],
      include: {
        topic: { select: { id: true, slug: true, title: true } },
        _count: { select: { turns: true } },
      },
    });
  }

  byId(id: string) {
    return this.prisma.interviewSession.findUnique({
      where: { id },
      include: {
        topic: true,
        turns: { orderBy: { turnIndex: 'asc' } },
      },
    });
  }

  async nextTurnIndex(sessionId: string): Promise<number> {
    const aggregate = await this.prisma.turn.aggregate({
      where: { sessionId },
      _max: { turnIndex: true },
    });
    return (aggregate._max.turnIndex ?? -1) + 1;
  }

  createTurn(input: { sessionId: string; turnIndex: number; role: string; transcript: string; phase?: string; payloadJson?: string }) {
    return this.prisma.turn.create({
      data: {
        sessionId: input.sessionId,
        turnIndex: input.turnIndex,
        role: input.role,
        transcript: input.transcript,
        ...(input.phase !== undefined ? { phase: input.phase } : {}),
        ...(input.payloadJson !== undefined ? { payloadJson: input.payloadJson } : {}),
      },
    });
  }

  /** Turn count with optional role/phase filters (FSM transition inputs). */
  countTurns(sessionId: string, filters: { role?: string; phase?: string } = {}): Promise<number> {
    return this.prisma.turn.count({
      where: {
        sessionId,
        ...(filters.role !== undefined ? { role: filters.role } : {}),
        ...(filters.phase !== undefined ? { phase: filters.phase } : {}),
      },
    });
  }

  /** Persists an FSM phase transition + the rebuilt phase history audit trail. */
  setPhase(sessionId: string, phase: string, phaseHistoryJson: string) {
    return this.prisma.interviewSession.update({
      where: { id: sessionId },
      data: { phase, phaseHistoryJson },
    });
  }

  listTurns(sessionId: string) {
    return this.prisma.turn.findMany({ where: { sessionId }, orderBy: { turnIndex: 'asc' } });
  }

  markInProgress(sessionId: string) {
    return this.prisma.interviewSession.update({
      where: { id: sessionId },
      data: { status: 'IN_PROGRESS', startedAt: new Date() },
    });
  }

  finish(sessionId: string, status: 'COMPLETED' | 'ABORTED' | 'FAILED', durationMs: number | null) {
    return this.prisma.interviewSession.update({
      where: { id: sessionId },
      data: {
        status,
        completedAt: new Date(),
        ...(durationMs !== null ? { durationMs } : {}),
      },
    });
  }

  updateSessionMeta(sessionId: string, sessionMetaJson: string) {
    return this.prisma.interviewSession.update({ where: { id: sessionId }, data: { sessionMetaJson } });
  }
}
