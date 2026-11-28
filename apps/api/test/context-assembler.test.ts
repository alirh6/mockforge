import { describe, expect, it } from 'vitest';
import { assembleInterviewContext } from '../src/services/context-assembler';

const SYSTEM = 'You are the interviewer. Drill brief follows. Evaluation criteria follow.';

function turns(count: number, contentPrefix = 'answer'): Array<{ role: 'user' | 'assistant'; content: string; phase: string }> {
  return Array.from({ length: count }, (_, index) => ({
    role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
    content: `${contentPrefix} ${index + 1}`,
    phase: index < 2 ? 'CLARIFICATION' : 'HIGH_LEVEL_DESIGN',
  }));
}

describe('assembleInterviewContext', () => {
  it('keeps everything verbatim when the conversation fits the budget', () => {
    const assembled = assembleInterviewContext({
      systemPrompt: SYSTEM,
      turns: turns(4),
      maxRecentTurns: 12,
      promptTokenBudget: 6000,
    });
    expect(assembled.compaction.compactedTurnCount).toBe(0);
    expect(assembled.compaction.summaryText).toBeNull();
    expect(assembled.messages).toHaveLength(5); // system + 4 turns
    expect(assembled.messages[0]).toEqual({ role: 'system', content: SYSTEM });
    expect(assembled.messages[1]?.content).toBe('answer 1');
    expect(assembled.compaction.estimatedPromptTokens).toBeGreaterThan(0);
    expect(assembled.compaction.estimatedPromptTokens).toBeLessThanOrEqual(assembled.compaction.tokenBudget);
  });

  it('compacts older turns into a phase-annotated summary beyond maxRecentTurns', () => {
    const assembled = assembleInterviewContext({
      systemPrompt: SYSTEM,
      turns: turns(20),
      maxRecentTurns: 6,
      promptTokenBudget: 6000,
    });
    expect(assembled.compaction.compactedTurnCount).toBe(14);
    expect(assembled.compaction.recentTurnCount).toBe(6);
    expect(assembled.compaction.summaryText).not.toBeNull();
    // The 6 most recent turns are kept verbatim, in order.
    expect(assembled.messages).toHaveLength(2 + 6); // system + summary-system + 6 turns
    expect(assembled.messages[assembled.messages.length - 1]?.content).toBe('answer 20');
    // Phase annotation present in the summary.
    expect(assembled.compaction.summaryText).toContain('[turn 1 · user · CLARIFICATION]');
    expect(assembled.compaction.summaryText).toContain('CLARIFICATION');
  });

  it('shrinks the recent window until the prompt fits the token budget', () => {
    const longContent = 'x'.repeat(2_000);
    const assembled = assembleInterviewContext({
      systemPrompt: SYSTEM,
      turns: turns(10, longContent),
      maxRecentTurns: 10,
      promptTokenBudget: 3_000,
      completionReserveTokens: 500,
    });
    expect(assembled.compaction.tokenBudget).toBe(2_500);
    // The window must have shrunk below the max to fit the budget.
    expect(assembled.compaction.recentTurnCount).toBeLessThan(10);
    expect(assembled.compaction.compactedTurnCount).toBeGreaterThan(0);
    expect(assembled.compaction.estimatedPromptTokens).toBeLessThanOrEqual(assembled.compaction.tokenBudget);
  });

  it('never drops the system prompt or the last turn, even under an impossible budget', () => {
    const assembled = assembleInterviewContext({
      systemPrompt: SYSTEM,
      turns: turns(6, 'y'.repeat(1_500)),
      maxRecentTurns: 6,
      promptTokenBudget: 300,
      completionReserveTokens: 100,
    });
    expect(assembled.messages[0]?.role).toBe('system');
    // The last turn is kept verbatim (its content is the 'y'-prefixed answer 6).
    expect(assembled.messages[assembled.messages.length - 1]?.content).toMatch(/6$/);
    expect(assembled.compaction.estimatedPromptTokens).toBeGreaterThan(assembled.compaction.tokenBudget);
  });

  it('handles the empty-transcript edge case', () => {
    const assembled = assembleInterviewContext({ systemPrompt: SYSTEM, turns: [] });
    expect(assembled.messages).toEqual([{ role: 'system', content: SYSTEM }]);
    expect(assembled.compaction.summaryText).toBeNull();
    expect(assembled.compaction.compactedTurnCount).toBe(0);
  });
});
