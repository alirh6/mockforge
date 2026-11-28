import { beforeEach, describe, expect, it } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import {
  buildEvaluationMessages,
  parseEvaluationResponse,
  EvaluationParseError,
} from '../src/services/evaluation-service';

const VALID_RESULT = {
  overallScore: 74,
  rubricScores: { technicalDepth: 80, scalability: 70, edgeCases: 60, communication: 90 },
  summary: 'Solid overall performance with quantified scale.',
  strengths: ['Quantified scale up front'],
  weaknesses: [],
  actionableTakeaways: ['Study failure modes of two-phase commits'],
};

describe('parseEvaluationResponse (strict JSON contract)', () => {
  it('parses a bare JSON object', () => {
    const parsed = parseEvaluationResponse(JSON.stringify(VALID_RESULT));
    expect(parsed.overallScore).toBe(74);
    expect(parsed.rubricScores.technicalDepth).toBe(80);
    expect(parsed.strengths).toEqual(['Quantified scale up front']);
    expect(parsed.weaknesses).toEqual([]);
  });

  it('parses a markdown-fenced JSON response', () => {
    const fenced = '```json\n' + JSON.stringify(VALID_RESULT, null, 2) + '\n```';
    const parsed = parseEvaluationResponse(fenced);
    expect(parsed.rubricScores.communication).toBe(90);
  });

  it('extracts the JSON object from surrounding prose', () => {
    const wrapped = 'Here is my evaluation:\n' + JSON.stringify(VALID_RESULT) + '\nHope this helps.';
    const parsed = parseEvaluationResponse(wrapped);
    expect(parsed.summary).toContain('Solid overall');
  });

  it('throws EvaluationParseError when no JSON object is present', () => {
    expect(() => parseEvaluationResponse('I cannot evaluate this interview.')).toThrowError(EvaluationParseError);
  });

  it('throws EvaluationParseError when the JSON violates the schema', () => {
    const invalid = JSON.stringify({ ...VALID_RESULT, rubricScores: { technicalDepth: 150 } });
    expect(() => parseEvaluationResponse(invalid)).toThrowError(EvaluationParseError);
    try {
      parseEvaluationResponse(invalid);
    } catch (cause) {
      expect((cause as Error).message).toContain('violated the JSON contract');
      expect((cause as Error).message).toContain('rubricScores');
    }
  });

  it('throws EvaluationParseError when required arrays are missing', () => {
    const missing = JSON.stringify({ overallScore: 50, rubricScores: VALID_RESULT.rubricScores, summary: 'x' });
    expect(() => parseEvaluationResponse(missing)).toThrowError(EvaluationParseError);
  });
});

describe('buildEvaluationMessages', () => {
  let prisma: PrismaClient | null = null;
  void prisma;

  beforeEach(() => {
    // no shared state — each test builds its own messages
  });

  const base = {
    drillTitle: 'Design a URL shortener at 20,000+ req/s',
    difficulty: 'SENIOR',
    evaluationFocus: { depth: ['ID generation'], edgeCases: ['hot keys'], scalability: ['sharding'], articulation: ['numbers'] },
    turns: [
      { actor: 'INTERVIEWER' as const, phase: 'CLARIFICATION', content: 'State your assumptions.' },
      { actor: 'CANDIDATE' as const, phase: 'CLARIFICATION', content: '20k req/s, 15B rows.' },
    ],
  };

  it('produces a system contract + annotated transcript', () => {
    const messages = buildEvaluationMessages(base);
    expect(messages).toHaveLength(2);
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content).toContain('EXACTLY ONE JSON object');
    expect(messages[0]?.content).toContain('"technicalDepth"');
    expect(messages[0]?.content).toContain('"ID generation"');
    expect(messages[1]?.content).toContain('[turn 1 · INTERVIEWER · CLARIFICATION]');
    expect(messages[1]?.content).toContain('20k req/s, 15B rows.');
  });

  it('truncates oversized transcripts with an explicit omission marker', () => {
    const longTurns = [{ ...base.turns[0]! }, { ...base.turns[1]!, content: 'z'.repeat(30_000) }];
    const messages = buildEvaluationMessages({ ...base, turns: longTurns, maxTranscriptChars: 2_000 });
    const user = messages[1]?.content ?? '';
    expect(user.length).toBeLessThan(3_500);
    expect(user).toContain('earlier turns omitted');
  });
});
