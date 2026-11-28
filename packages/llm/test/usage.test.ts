import { describe, expect, it } from 'vitest';
import { buildEstimatedUsage, estimatePromptTokens, estimateTokens } from '../src/index';

describe('token estimation', () => {
  it('uses the documented characters-per-token heuristic', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('abcdefgh')).toBe(2);
  });

  it('adds per-message overhead to prompt estimates', () => {
    const messages = [{ content: 'abcd' }, { content: 'abcdefgh' }];
    // (1 + 4) + (2 + 4)
    expect(estimatePromptTokens(messages)).toBe(11);
  });

  it('flags estimated usage records', () => {
    const usage = buildEstimatedUsage([{ content: 'candidate answer' }], 'interviewer turn');
    expect(usage.estimated).toBe(true);
    expect(usage.promptTokens).toBeGreaterThan(0);
    expect(usage.completionTokens).toBeGreaterThan(0);
  });
});
