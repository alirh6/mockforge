import { describe, expect, it } from 'vitest';
import {
  DIFFICULTY_CALIBRATION,
  GENERIC_DRILL_SEED,
  INTERVIEWER_BASE_PROMPT,
  MAX_HISTORY_TURNS,
  TRACK_PLAYBOOKS,
  composeInterviewSystemPrompt,
} from '../src/index';

function compose(overrides: Partial<Parameters<typeof composeInterviewSystemPrompt>[0]> = {}) {
  return composeInterviewSystemPrompt({
    track: 'SYSTEM_DESIGN',
    difficulty: 'SENIOR',
    topicTitle: 'Design a URL shortener at 20,000+ req/s',
    topicSystemPromptSeed: 'Run the drill on URL shorteners; demand capacity math first.',
    turnIndex: 0,
    plannedTurns: 8,
    mode: 'TEXT',
    phase: 'CLARIFICATION',
    ...overrides,
  });
}

describe('composeInterviewSystemPrompt', () => {
  it('composes base contract, track playbook, calibration, and drill brief', () => {
    const prompt = compose();
    expect(prompt).toContain(INTERVIEWER_BASE_PROMPT);
    expect(prompt).toContain(TRACK_PLAYBOOKS.SYSTEM_DESIGN);
    expect(prompt).toContain(DIFFICULTY_CALIBRATION.SENIOR);
    expect(prompt).toContain('Run the drill on URL shorteners; demand capacity math first.');
    expect(prompt).toContain('Design a URL shortener at 20,000+ req/s');
  });

  it('selects the playbook for each track', () => {
    expect(compose({ track: 'LANGUAGE_RUNTIME' })).toContain(TRACK_PLAYBOOKS.LANGUAGE_RUNTIME);
    expect(compose({ track: 'OPERATING_SYSTEMS' })).toContain(TRACK_PLAYBOOKS.OPERATING_SYSTEMS);
    expect(compose({ track: 'DATABASES' })).toContain(TRACK_PLAYBOOKS.DATABASES);
  });

  it('marks the final turn and the voice mode', () => {
    const finalVoice = compose({ turnIndex: 7, plannedTurns: 8, mode: 'VOICE' });
    expect(finalVoice).toContain('the final turn');
    expect(finalVoice).toContain('Mode: VOICE');
    const midText = compose({ turnIndex: 2, plannedTurns: 8, mode: 'TEXT' });
    expect(midText).toContain('turn 3 of 8');
    expect(midText).toContain('Mode: TEXT');
  });

  it('rejects an empty drill brief', () => {
    expect(() => compose({ topicSystemPromptSeed: '   ' })).toThrowError(/must not be empty/);
  });

  it('keeps the unyielding behavioral contract hardcoded', () => {
    expect(INTERVIEWER_BASE_PROMPT).toContain('EXACTLY ONE question per message');
    expect(INTERVIEWER_BASE_PROMPT).toContain('Never reveal');
    expect(MAX_HISTORY_TURNS).toBeGreaterThan(0);
    expect(GENERIC_DRILL_SEED.length).toBeGreaterThan(50);
  });
});
