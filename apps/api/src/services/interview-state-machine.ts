import {
  PHASE_MAX_CANDIDATE_TURNS,
  PHASE_MIN_CANDIDATE_TURNS,
  interviewPhaseSchema,
  nextPhaseInSequence,
  phaseSignalDetected,
  type InterviewPhase,
} from '@mockforge/contracts';

/**
 * Phase 4 — interview FSM transition engine (pure, deterministic).
 *
 * Policy (evaluated in order, first match wins):
 *   1. `EVALUATED` / `WRAP_UP` are terminal for the per-turn engine — `EVALUATED`
 *      is set by the evaluation pipeline, `WRAP_UP` ends only via completion.
 *   2. Planned-turn budget: when the candidate has consumed all but one of the
 *      planned candidate turns, force `WRAP_UP` (the final exchange is reserved
 *      for the wrap-up itself).
 *   3. Phase objectives signalled AND minimum answers met → advance.
 *   4. Maximum answers reached → force-advance (no silent phase stalls).
 *   5. Otherwise stay with an auditable reason.
 */

export interface PhaseDecisionInput {
  currentPhase: string;
  /** Candidate (USER) turns already recorded inside `currentPhase`. */
  candidateTurnsInPhase: number;
  /** Candidate (USER) turns recorded across the whole session, before this one. */
  totalCandidateTurns: number;
  plannedTurns: number;
  /** The candidate's latest answer (signal detection input). */
  latestCandidateTranscript: string;
}

export interface PhaseDecision {
  nextPhase: InterviewPhase;
  transitioned: boolean;
  reason: string;
}

/** Defensive phase coercion: unknown/corrupted values fall back to the start phase. */
export function asInterviewPhase(value: string): InterviewPhase {
  const parsed = interviewPhaseSchema.safeParse(value);
  return parsed.success ? parsed.data : 'CLARIFICATION';
}

export function decideNextPhase(input: PhaseDecisionInput): PhaseDecision {
  const currentPhase = asInterviewPhase(input.currentPhase);
  const candidateTurnsIncludingThis = input.candidateTurnsInPhase + 1;
  const totalCandidateTurnsIncludingThis = input.totalCandidateTurns + 1;

  if (currentPhase === 'EVALUATED') {
    return { nextPhase: 'EVALUATED', transitioned: false, reason: 'already-evaluated' };
  }
  if (currentPhase === 'WRAP_UP') {
    return { nextPhase: 'WRAP_UP', transitioned: false, reason: 'wrap-up-ongoing' };
  }

  const wrapUpBudget = Math.max(1, input.plannedTurns - 1);
  if (totalCandidateTurnsIncludingThis >= wrapUpBudget) {
    return { nextPhase: 'WRAP_UP', transitioned: true, reason: 'planned-turn-budget-reached' };
  }

  const next = nextPhaseInSequence(currentPhase);
  if (next === null) {
    return { nextPhase: currentPhase, transitioned: false, reason: 'terminal-phase' };
  }

  const minTurns = PHASE_MIN_CANDIDATE_TURNS[currentPhase];
  const maxTurns = PHASE_MAX_CANDIDATE_TURNS[currentPhase];
  const signal = phaseSignalDetected(currentPhase, input.latestCandidateTranscript);

  if (candidateTurnsIncludingThis >= maxTurns) {
    return { nextPhase: next, transitioned: true, reason: 'max-turns-reached' };
  }
  if (candidateTurnsIncludingThis >= minTurns && signal) {
    return { nextPhase: next, transitioned: true, reason: 'phase-objectives-signalled' };
  }

  return {
    nextPhase: currentPhase,
    transitioned: false,
    reason: signal ? 'min-turns-not-reached' : 'objectives-not-yet-signalled',
  };
}
