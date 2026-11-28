import { describe, expect, it } from 'vitest';
import { MetricsService } from '../src/services/metrics';
import { SlidingWindowRateLimiter } from '../src/services/rate-limiter';
import { sanitizeTranscript } from '../src/lib/sanitize';

describe('MetricsService', () => {
  it('tracks session lifecycle counters', () => {
    const m = new MetricsService();
    m.recordSessionCreated();
    m.recordSessionCreated();
    m.recordSessionCompleted();
    m.recordSessionAborted();
    const snap = m.getSnapshot();
    expect(snap.counters.sessionsCreated).toBe(2);
    expect(snap.counters.sessionsCompleted).toBe(1);
    expect(snap.counters.sessionsAborted).toBe(1);
  });

  it('tracks evaluation outcomes', () => {
    const m = new MetricsService();
    m.recordEvaluationCompleted();
    m.recordEvaluationFailed();
    expect(m.getSnapshot().counters.evaluationsCompleted).toBe(1);
    expect(m.getSnapshot().counters.evaluationsFailed).toBe(1);
  });

  it('tracks stream start/end without going negative', () => {
    const m = new MetricsService();
    m.recordStreamStart();
    m.recordStreamStart();
    m.recordStreamEnd();
    expect(m.getSnapshot().active.streams).toBe(1);
    m.recordStreamEnd();
    m.recordStreamEnd(); // over-decrement is safe
    expect(m.getSnapshot().active.streams).toBe(0);
  });

  it('tracks LLM latency with a rolling window and token totals', () => {
    const m = new MetricsService();
    for (let i = 1; i <= 105; i++) {
      m.recordLlmCall(i * 10, 100, 50);
    }
    const snap = m.getSnapshot();
    expect(snap.llm.totalCalls).toBe(100); // rolling window capped
    expect(snap.llm.maxLatencyMs).toBe(1050);
    expect(snap.llm.totalPromptTokens).toBe(10_500);
    expect(snap.llm.totalCompletionTokens).toBe(5_250);
  });

  it('tracks FSM transitions by key', () => {
    const m = new MetricsService();
    m.recordFsmTransition('CLARIFICATION', 'HIGH_LEVEL_DESIGN');
    m.recordFsmTransition('CLARIFICATION', 'HIGH_LEVEL_DESIGN');
    m.recordFsmTransition('HIGH_LEVEL_DESIGN', 'DEEP_DIVE');
    const snap = m.getSnapshot();
    expect(snap.fsm.transitionCounts['CLARIFICATION→HIGH_LEVEL_DESIGN']).toBe(2);
    expect(snap.fsm.transitionCounts['HIGH_LEVEL_DESIGN→DEEP_DIVE']).toBe(1);
  });

  it('reports runtime heap and RSS', () => {
    const snap = new MetricsService().getSnapshot();
    expect(snap.runtime.heapUsedMb).toBeGreaterThan(0);
    expect(snap.runtime.rssMb).toBeGreaterThan(0);
    expect(snap.runtime.pid).toBeGreaterThan(0);
  });
});

describe('SlidingWindowRateLimiter', () => {
  it('allows requests under the limit', () => {
    const rl = new SlidingWindowRateLimiter(3, 60_000);
    expect(rl.check('ip1').allowed).toBe(true);
    expect(rl.check('ip1').allowed).toBe(true);
    expect(rl.check('ip1').remaining).toBe(0);
  });

  it('blocks requests over the limit and reports retryAfterMs', () => {
    const rl = new SlidingWindowRateLimiter(2, 60_000);
    rl.check('ip1');
    rl.check('ip1');
    const blocked = rl.check('ip1');
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterMs).toBeGreaterThan(0);
  });

  it('isolates keys independently', () => {
    const rl = new SlidingWindowRateLimiter(1, 60_000);
    expect(rl.check('ip1').allowed).toBe(true);
    expect(rl.check('ip2').allowed).toBe(true);
  });

  it('allows requests again after the window expires', () => {
    // Use a 1ms window — after a short sleep the window resets
    const rl = new SlidingWindowRateLimiter(1, 1);
    rl.check('ip1');
    const start = Date.now();
    while (Date.now() - start < 5) { /* spin */ }
    expect(rl.check('ip1').allowed).toBe(true);
  });
});

describe('sanitizeTranscript', () => {
  it('strips null bytes', () => {
    expect(sanitizeTranscript('hello\x00world')).toBe('helloworld');
  });

  it('strips control characters but preserves newlines, tabs, and carriage returns', () => {
    expect(sanitizeTranscript('line1\x01\x02line2\n\ttabbed\r\n')).toBe('line1line2\n\ttabbed\r\n');
  });

  it('preserves surrounding whitespace (Zod trims at the boundary)', () => {
    expect(sanitizeTranscript('  padded  ')).toBe('  padded  ');
  });

  it('preserves normal text unchanged', () => {
    expect(sanitizeTranscript('Normal answer with p99, SLA, and 15B rows.')).toBe(
      'Normal answer with p99, SLA, and 15B rows.',
    );
  });

  it('passes through whitespace-only strings (Zod trims at the boundary)', () => {
    expect(sanitizeTranscript('')).toBe('');
    expect(sanitizeTranscript('   ')).toBe('   ');
  });
});
