import { z } from 'zod';

/**
 * Interview lifecycle state machine — shared domain contract.
 *
 * The lifecycle is a linear phase sequence; the transition POLICY lives in
 * apps/api/src/services/interview-state-machine.ts, while the per-phase
 * budgets, signal patterns and prompt-steering directives are defined here so
 * both backend and client can rely on them without duplication.
 */

export const INTERVIEW_PHASES = [
  'CLARIFICATION',
  'HIGH_LEVEL_DESIGN',
  'DEEP_DIVE',
  'EDGE_CASES_AND_FAILURE_MODES',
  'WRAP_UP',
  'EVALUATED',
] as const;
export type InterviewPhase = (typeof INTERVIEW_PHASES)[number];
export const interviewPhaseSchema = z.enum(INTERVIEW_PHASES);

/** Linear phase order; `EVALUATED` is terminal (set by the evaluation engine). */
export const PHASE_SEQUENCE: readonly InterviewPhase[] = INTERVIEW_PHASES;

export function nextPhaseInSequence(phase: InterviewPhase): InterviewPhase | null {
  const index = PHASE_SEQUENCE.indexOf(phase);
  if (index === -1) {
    return null;
  }
  const next = PHASE_SEQUENCE[index + 1];
  return next ?? null;
}

/** Minimum candidate answers required inside a phase before it may advance. */
export const PHASE_MIN_CANDIDATE_TURNS: Record<InterviewPhase, number> = {
  CLARIFICATION: 1,
  HIGH_LEVEL_DESIGN: 2,
  DEEP_DIVE: 2,
  EDGE_CASES_AND_FAILURE_MODES: 2,
  WRAP_UP: 1,
  EVALUATED: 0,
};

/** Force-advance threshold: phases must not stall beyond this many answers. */
export const PHASE_MAX_CANDIDATE_TURNS: Record<InterviewPhase, number> = {
  CLARIFICATION: 3,
  HIGH_LEVEL_DESIGN: 4,
  DEEP_DIVE: 4,
  EDGE_CASES_AND_FAILURE_MODES: 4,
  WRAP_UP: 2,
  EVALUATED: 0,
};

/**
 * Heuristic signal patterns: the candidate demonstrating the CURRENT phase's
 * objectives. These steer phase advancement — they are deliberately simple,
 * deterministic and auditable (no NLP claims).
 */
export const PHASE_SIGNAL_PATTERNS: Record<InterviewPhase, readonly RegExp[]> = {
  CLARIFICATION: [
    /\b(requirements?|scale|traffic|qps|rps|latency|p99|sla|slo|users?|concurrency|data (volume|size|model)|assumptions?|constraints?|budget|deadline)\b/i,
  ],
  HIGH_LEVEL_DESIGN: [
    /\b(architecture|component|service|api|endpoint|database|queue|cache|shard|sharding|load balancer|gateway|storage|schema|microservice|monolith|data ?flow)\b/i,
  ],
  DEEP_DIVE: [
    /\b(bottleneck|hot path|percentile|index|lock|mutex|throughput|garbage collection|gc|memory|profile|complexity|amortized|batch|pipelin|io|eviction|compaction)\b/i,
  ],
  EDGE_CASES_AND_FAILURE_MODES: [
    /\b(failure|failover|outage|retr(?:y|ies)|idempoten\w*|partition|split.brain|deadlock|race condition|timeout|degrad\w*|fallback|rollback|poison|duplicate|data loss|circuit)\b/i,
  ],
  WRAP_UP: [/\b(summary|recap|trade-?offs?|risks?|next steps?|more time|conclusion|to (sum|conclude))\b/i],
  EVALUATED: [],
};

export function phaseSignalDetected(phase: InterviewPhase, transcript: string): boolean {
  const patterns = PHASE_SIGNAL_PATTERNS[phase];
  if (patterns.length === 0) {
    return false;
  }
  return patterns.some((pattern) => pattern.test(transcript));
}

/** Prompt-steering directive injected into the interviewer system prompt. */
export const PHASE_STEERING_DIRECTIVES: Record<InterviewPhase, string> = {
  CLARIFICATION:
    'PHASE FOCUS — CLARIFICATION: stay on requirements only. Force the candidate to state scale, latency targets, data volume and explicit assumptions before any architecture is discussed. Reject architecture talk until the numbers are on the table.',
  HIGH_LEVEL_DESIGN:
    'PHASE FOCUS — HIGH-LEVEL DESIGN: extract the end-to-end architecture: components, responsibilities, data flow and APIs. Forbid deep internals; force an explicit trade-off statement for every major choice.',
  DEEP_DIVE:
    'PHASE FOCUS — DEEP DIVE: attack the internals of what the candidate designed — storage engines, concurrency, hot paths, memory, queueing. Demand mechanism-level answers and numbers; accept no hand-waving.',
  EDGE_CASES_AND_FAILURE_MODES:
    'PHASE FOCUS — EDGE CASES & FAILURE MODES: enumerate failure modes with the candidate: partial failures, retries, idempotency, partitions, clock issues, poison inputs. Every design claim must survive a component dying mid-request.',
  WRAP_UP: 'PHASE FOCUS — WRAP-UP: require a structured summary of the design, the top trade-offs and the biggest remaining risk. Introduce no new topics.',
  EVALUATED: 'PHASE FOCUS — EVALUATED: the interview is finished and scored.',
};

export function phaseSteeringDirective(phase: InterviewPhase): string {
  return PHASE_STEERING_DIRECTIVES[phase];
}

/** Audit-trail entry appended to the session on every phase transition. */
export const phaseHistoryEntrySchema = z.object({
  phase: interviewPhaseSchema,
  atTurn: z.number().int().min(0),
  reason: z.string().min(1).max(160),
});
export const phaseHistorySchema = z.array(phaseHistoryEntrySchema).max(64);
export type PhaseHistoryEntry = z.infer<typeof phaseHistoryEntrySchema>;
