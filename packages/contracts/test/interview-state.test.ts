import { describe, expect, it } from 'vitest';
import {
  INTERVIEW_PHASES,
  PHASE_MAX_CANDIDATE_TURNS,
  PHASE_MIN_CANDIDATE_TURNS,
  PHASE_SEQUENCE,
  PHASE_SIGNAL_PATTERNS,
  PHASE_STEERING_DIRECTIVES,
  interviewPhaseSchema,
  nextPhaseInSequence,
  phaseSignalDetected,
  phaseSteeringDirective,
} from '../src/index';

describe('interview state contract', () => {
  it('defines the exact phase sequence', () => {
    expect(PHASE_SEQUENCE).toEqual([
      'CLARIFICATION',
      'HIGH_LEVEL_DESIGN',
      'DEEP_DIVE',
      'EDGE_CASES_AND_FAILURE_MODES',
      'WRAP_UP',
      'EVALUATED',
    ]);
    expect(nextPhaseInSequence('WRAP_UP')).toBe('EVALUATED');
    expect(nextPhaseInSequence('EVALUATED')).toBeNull();
  });

  it('defines complete min/max/steering tables for every phase', () => {
    for (const phase of INTERVIEW_PHASES) {
      expect(PHASE_MIN_CANDIDATE_TURNS[phase]).toBeGreaterThanOrEqual(0);
      expect(PHASE_MAX_CANDIDATE_TURNS[phase]).toBeGreaterThanOrEqual(PHASE_MIN_CANDIDATE_TURNS[phase]);
      expect(PHASE_STEERING_DIRECTIVES[phase].length).toBeGreaterThan(40);
      expect(interviewPhaseSchema.safeParse(phase).success).toBe(true);
    }
  });

  it('detects phase signals deterministically', () => {
    expect(phaseSignalDetected('CLARIFICATION', 'Assume 20k QPS with p99 80ms and 15B rows.')).toBe(true);
    expect(phaseSignalDetected('CLARIFICATION', 'I would build some services.')).toBe(false);
    expect(phaseSignalDetected('DEEP_DIVE', 'The bottleneck is the hot partition index.')).toBe(true);
    expect(phaseSignalDetected('EDGE_CASES_AND_FAILURE_MODES', 'Retries must be idempotent.')).toBe(true);
    expect(phaseSignalDetected('EVALUATED', 'anything')).toBe(false);
  });

  it('rejects unknown phases', () => {
    expect(interviewPhaseSchema.safeParse('QUANT').success).toBe(false);
  });
});
