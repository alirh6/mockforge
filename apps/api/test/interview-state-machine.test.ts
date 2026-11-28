import { describe, expect, it } from 'vitest';
import { decideNextPhase, type PhaseDecisionInput } from '../src/services/interview-state-machine';

function input(overrides: Partial<PhaseDecisionInput> = {}): PhaseDecisionInput {
  return {
    currentPhase: 'CLARIFICATION',
    candidateTurnsInPhase: 0,
    totalCandidateTurns: 0,
    plannedTurns: 8,
    latestCandidateTranscript: 'Let me think about this.',
    ...overrides,
  };
}

describe('decideNextPhase (interview FSM)', () => {
  it('stays in CLARIFICATION when objectives are not yet signalled', () => {
    const decision = decideNextPhase(input());
    expect(decision.nextPhase).toBe('CLARIFICATION');
    expect(decision.transitioned).toBe(false);
    expect(decision.reason).toBe('objectives-not-yet-signalled');
  });

  it('advances CLARIFICATION → HIGH_LEVEL_DESIGN when min turns met and signal detected', () => {
    const decision = decideNextPhase(
      input({
        candidateTurnsInPhase: 1,
        totalCandidateTurns: 1,
        latestCandidateTranscript: 'Assume 20,000 req/s, p99 latency of 80ms and 15 billion rows.',
      }),
    );
    expect(decision.nextPhase).toBe('HIGH_LEVEL_DESIGN');
    expect(decision.transitioned).toBe(true);
    expect(decision.reason).toBe('phase-objectives-signalled');
  });

  it('force-advances at the phase maximum even without a signal', () => {
    const decision = decideNextPhase(input({ candidateTurnsInPhase: 2, totalCandidateTurns: 2 }));
    expect(decision.nextPhase).toBe('HIGH_LEVEL_DESIGN');
    expect(decision.reason).toBe('max-turns-reached');
  });

  it('walks the full sequence in order: HIGH_LEVEL_DESIGN → DEEP_DIVE → EDGE_CASES → WRAP_UP', () => {
    expect(
      decideNextPhase(
        input({
          currentPhase: 'HIGH_LEVEL_DESIGN',
          candidateTurnsInPhase: 2,
          totalCandidateTurns: 3,
          latestCandidateTranscript: 'The architecture has an API gateway, a cache tier and a sharded database.',
        }),
      ).nextPhase,
    ).toBe('DEEP_DIVE');
    expect(
      decideNextPhase(
        input({
          currentPhase: 'DEEP_DIVE',
          candidateTurnsInPhase: 2,
          totalCandidateTurns: 5,
          latestCandidateTranscript: 'The bottleneck is the index; throughput is bounded by the hot partition.',
        }),
      ).nextPhase,
    ).toBe('EDGE_CASES_AND_FAILURE_MODES');
    expect(
      decideNextPhase(
        input({
          currentPhase: 'EDGE_CASES_AND_FAILURE_MODES',
          candidateTurnsInPhase: 2,
          totalCandidateTurns: 5,
          latestCandidateTranscript: 'On failure we fail over; retries are idempotent so duplicates are safe.',
        }),
      ).nextPhase,
    ).toBe('WRAP_UP');
  });

  it('forces WRAP_UP when the planned candidate-turn budget is consumed', () => {
    const decision = decideNextPhase(input({ currentPhase: 'DEEP_DIVE', totalCandidateTurns: 7, plannedTurns: 8 }));
    expect(decision.nextPhase).toBe('WRAP_UP');
    expect(decision.transitioned).toBe(true);
    expect(decision.reason).toBe('planned-turn-budget-reached');
  });

  it('holds WRAP_UP: the per-turn engine never sets EVALUATED', () => {
    const decision = decideNextPhase(input({ currentPhase: 'WRAP_UP', totalCandidateTurns: 7, plannedTurns: 8 }));
    expect(decision.nextPhase).toBe('WRAP_UP');
    expect(decision.transitioned).toBe(false);
    expect(decision.reason).toBe('wrap-up-ongoing');
  });

  it('holds EVALUATED as terminal', () => {
    const decision = decideNextPhase(input({ currentPhase: 'EVALUATED' }));
    expect(decision.nextPhase).toBe('EVALUATED');
    expect(decision.reason).toBe('already-evaluated');
  });

  it('coerces unknown persisted phases back to CLARIFICATION', () => {
    const decision = decideNextPhase(input({ currentPhase: 'CORRUPTED_PHASE' }));
    expect(decision.nextPhase).toBe('CLARIFICATION');
  });
});
