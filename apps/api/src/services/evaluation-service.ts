import {
  computeOverallScore,
  evaluationResultSchema,
  phaseHistorySchema,
  type EvaluationResult,
  type PhaseHistoryEntry,
  type RubricScores,
  type TopicEvaluationFocus,
} from '@mockforge/contracts';
import type { ChatMessage } from '@mockforge/llm';
import { parseJsonField } from '@mockforge/db';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { notFoundError } from '../errors';
import type { LlmOrchestrator } from './llm-orchestrator';
import type { TopicService } from './topic-service';

/**
 * Phase 4 — structured evaluation & scoring pipeline.
 *
 * Triggered when a session is completed (and re-runnable on demand). Builds a
 * strict evaluation prompt from the phase-annotated transcript, forces the LLM
 * to answer with the JSON contract from `packages/contracts/evaluation.ts`,
 * parses/validates it, recomputes the weighted total server-side, and persists
 * everything into the `Evaluation` row + the session entity.
 */

export class EvaluationParseError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'EvaluationParseError';
  }
}

export type EvaluationRunStatus = 'COMPLETED' | 'FAILED' | 'SKIPPED';

export interface EvaluationRunResult {
  status: EvaluationRunStatus;
  overallScore: number | null;
  error: string | null;
}

export interface EvaluationView {
  id: string;
  sessionId: string;
  status: 'PENDING' | 'COMPLETED' | 'FAILED';
  overallScore: number | null;
  rubricScores: RubricScores | null;
  summary: string | null;
  strengths: string[];
  weaknesses: string[];
  actionableTakeaways: string[];
  error: string | null;
  modelUsed: string | null;
  createdAt: string;
}

export interface EvaluationTranscriptTurn {
  actor: 'INTERVIEWER' | 'CANDIDATE';
  phase: string;
  content: string;
}

export interface BuildEvaluationPromptInput {
  drillTitle: string;
  difficulty: string;
  evaluationFocus: TopicEvaluationFocus | null;
  turns: readonly EvaluationTranscriptTurn[];
  /** Hard character cap for the transcript body (defensive budget). Default 24,000. */
  maxTranscriptChars?: number;
}

const TRANSCRIPT_SEPARATOR = '\n\n';

/**
 * Builds the evaluation prompt: a strict system contract plus the
 * phase-annotated transcript (recent turns kept, older turns truncated with an
 * explicit omission marker when the defensive budget is exceeded).
 */
export function buildEvaluationMessages(input: BuildEvaluationPromptInput): ChatMessage[] {
  const maxTranscriptChars = Math.max(1_000, input.maxTranscriptChars ?? 24_000);
  const lines = input.turns.map((turn, index) => {
    const singleLine = turn.content.replace(/\s+/g, ' ').trim();
    return `[turn ${index + 1} · ${turn.actor} · ${turn.phase}] ${singleLine}`;
  });
  let transcript = lines.join(TRANSCRIPT_SEPARATOR);
  let omitted = 0;
  if (transcript.length > maxTranscriptChars) {
    const kept = transcript.slice(-maxTranscriptChars);
    const boundary = kept.indexOf(TRANSCRIPT_SEPARATOR);
    const trimmed = boundary >= 0 ? kept.slice(boundary + TRANSCRIPT_SEPARATOR.length) : kept;
    omitted = lines.length - trimmed.split(TRANSCRIPT_SEPARATOR).length;
    transcript = trimmed;
  }

  const anchors =
    input.evaluationFocus !== null
      ? JSON.stringify(input.evaluationFocus, null, 2)
      : '(no drill-specific anchors — score against the general rubric)';

  const system = [
    'You are the MockForge evaluation engine: a strict, FAANG-calibrated interviewer scoring a completed technical interview.',
    'Respond with EXACTLY ONE JSON object and nothing else — no markdown fences, no prose before or after.',
    'Required JSON shape:',
    '{',
    '  "overallScore": <integer 0-100>,',
    '  "rubricScores": { "technicalDepth": <0-100>, "scalability": <0-100>, "edgeCases": <0-100>, "communication": <0-100> },',
    '  "summary": "<2-4 sentence verdict>",',
    '  "strengths": ["<specific, evidence-backed strength>"],',
    '  "weaknesses": ["<specific gap or wrong claim>"],',
    '  "actionableTakeaways": ["<concrete study/practice action>"],',
    '}',
    'Rubric definitions: technicalDepth = mechanism-level correctness of everything designed; scalability = quantified scaling story (sharding, hot paths, budgets); edgeCases = failure-mode coverage and recovery; communication = structure, clarity and explicit quantification.',
    'Scoring calibration: be ungenerous. 90+ requires staff-level, fully quantified rigor on every axis; 70-89 is strong senior; below 50 means fundamental gaps.',
    `Drill-specific scoring anchors (authoritative when present): ${anchors}`,
    `Candidate level being examined: ${input.difficulty}.`,
  ].join('\n');

  const user = [
    `DRILL: ${input.drillTitle}`,
    `Difficulty: ${input.difficulty}`,
    'Phase-annotated transcript (INTERVIEWER turns are the questions, CANDIDATE turns are the answers):',
    transcript,
    ...(omitted > 0 ? [`[{${omitted} earlier turns omitted for context budget — evaluate what is visible}]`] : []),
  ].join('\n\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/** Extracts and validates the evaluation JSON contract from a raw LLM reply. */
export function parseEvaluationResponse(raw: string): EvaluationResult {
  let candidate = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(candidate);
  if (fenced?.[1] !== undefined) {
    candidate = fenced[1].trim();
  }
  const first = candidate.indexOf('{');
  const last = candidate.lastIndexOf('}');
  if (first === -1 || last === -1 || last <= first) {
    throw new EvaluationParseError('No JSON object found in the evaluation response.');
  }
  candidate = candidate.slice(first, last + 1);
  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate);
  } catch (cause) {
    throw new EvaluationParseError('Evaluation response is not valid JSON.', { cause });
  }
  const result = evaluationResultSchema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ');
    throw new EvaluationParseError(`Evaluation response violated the JSON contract: ${issues}`, { cause: result.error });
  }
  return result.data;
}

export interface EvaluationServiceDeps {
  prisma: PrismaClient;
  topics: TopicService;
  orchestrator: LlmOrchestrator;
}

export class EvaluationService {
  private readonly deps: EvaluationServiceDeps;

  constructor(deps: EvaluationServiceDeps) {
    this.deps = deps;
  }

  /** Reads and validates the evaluation for a session (null when none exists). */
  async getForSession(sessionId: string): Promise<EvaluationView | null> {
    const row = await this.deps.prisma.evaluation.findUnique({ where: { sessionId } });
    if (row === null) {
      return null;
    }
    const rubricScores: RubricScores | null =
      row.depthScore === null || row.edgeCaseScore === null || row.scalabilityScore === null || row.articulationScore === null
        ? null
        : {
            technicalDepth: row.depthScore,
            scalability: row.scalabilityScore,
            edgeCases: row.edgeCaseScore,
            communication: row.articulationScore,
          };
    const strengths = parseJsonField('strengthsJson', row.strengthsJson, z.array(z.string())) ?? [];
    return {
      id: row.id,
      sessionId: row.sessionId,
      status: row.status as EvaluationView['status'],
      overallScore: row.overallScore,
      rubricScores,
      summary: row.summary === '' ? null : row.summary,
      strengths,
      weaknesses: parseJsonField('weaknessesJson', row.weaknessesJson, z.array(z.string())) ?? [],
      actionableTakeaways: parseJsonField('takeawaysJson', row.takeawaysJson, z.array(z.string())) ?? [],
      error: row.error,
      modelUsed: row.modelUsed,
      createdAt: row.createdAt.toISOString(),
    };
  }

  /**
   * Runs the structured evaluation for one session. Never throws for LLM or
   * parse failures — those persist a FAILED row and are returned as a result,
   * so the completion flow stays resilient.
   */
  async runForSession(sessionId: string): Promise<EvaluationRunResult> {
    const session = await this.deps.prisma.interviewSession.findUnique({
      where: { id: sessionId },
      include: { turns: { orderBy: { turnIndex: 'asc' } }, topic: true },
    });
    if (session === null) {
      throw notFoundError('Interview session');
    }

    const candidateTurns = session.turns.filter((turn) => turn.role === 'USER');
    if (candidateTurns.length === 0) {
      return { status: 'SKIPPED', overallScore: null, error: 'Session has no candidate turns; nothing to evaluate.' };
    }

    await this.deps.prisma.evaluation.upsert({
      where: { sessionId },
      update: { status: 'PENDING', error: null },
      create: {
        sessionId,
        status: 'PENDING',
        depthScore: 0,
        edgeCaseScore: 0,
        scalabilityScore: 0,
        articulationScore: 0,
        overallScore: 0,
        summary: '',
        strengthsJson: '[]',
        gapsJson: '[]',
      },
    });

    try {
      const topicDetail = session.topicId !== null ? await this.deps.topics.byId(session.topicId) : null;
      const turns = session.turns
        .filter((turn) => (turn.role === 'USER' || turn.role === 'ASSISTANT') && turn.transcript.trim().length > 0)
        .map((turn) => ({
          actor: turn.role === 'USER' ? ('CANDIDATE' as const) : ('INTERVIEWER' as const),
          phase: turn.phase ?? session.phase,
          content: turn.transcript,
        }));
      const messages = buildEvaluationMessages({
        drillTitle: session.topic?.title ?? 'Custom drill',
        difficulty: session.difficulty,
        evaluationFocus: topicDetail?.evaluationFocus ?? null,
        turns,
      });
      const completion = await this.deps.orchestrator.complete({ messages });
      const parsed = parseEvaluationResponse(completion.content);
      const overall = computeOverallScore({
        depth: parsed.rubricScores.technicalDepth,
        edgeCases: parsed.rubricScores.edgeCases,
        scalability: parsed.rubricScores.scalability,
        articulation: parsed.rubricScores.communication,
      });

      // Atomic: evaluation row + session totalScore/phase must succeed or fail
      // together — a crash between them would leave an inconsistent session.
      const history = parseJsonField('phaseHistoryJson', session.phaseHistoryJson, phaseHistorySchema) ?? [];
      const nextHistory = phaseHistorySchema.parse([
        ...history.filter((entry) => entry.phase !== 'EVALUATED'),
        { phase: 'EVALUATED', atTurn: session.turns.length, reason: 'evaluation-completed' },
      ]);
      await this.deps.prisma.$transaction(async (tx) => {
        await tx.evaluation.update({
          where: { sessionId },
          data: {
            status: 'COMPLETED',
            depthScore: parsed.rubricScores.technicalDepth,
            edgeCaseScore: parsed.rubricScores.edgeCases,
            scalabilityScore: parsed.rubricScores.scalability,
            articulationScore: parsed.rubricScores.communication,
            overallScore: overall,
            summary: parsed.summary,
            strengthsJson: JSON.stringify(parsed.strengths),
            weaknessesJson: JSON.stringify(parsed.weaknesses),
            takeawaysJson: JSON.stringify(parsed.actionableTakeaways),
            gapsJson: '[]',
            modelUsed: completion.model,
            promptTokens: completion.usage.promptTokens,
            completionTokens: completion.usage.completionTokens,
            error: null,
          },
        });
        await tx.interviewSession.update({
          where: { id: sessionId },
          data: { totalScore: overall, phase: 'EVALUATED', phaseHistoryJson: JSON.stringify(nextHistory) },
        });
      });

      return { status: 'COMPLETED', overallScore: overall, error: null };
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Evaluation failed.';
      await this.deps.prisma.evaluation
        .update({ where: { sessionId }, data: { status: 'FAILED', error: message.slice(0, 500) } })
        .catch(() => undefined);
      return { status: 'FAILED', overallScore: null, error: message };
    }
  }
}
