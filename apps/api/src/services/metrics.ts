/**
 * Phase 6 — in-memory metrics service. Tracks counters, gauges, and rolling
 * latency timings for LLM calls, FSM transitions, and session lifecycle
 * events. Zero external dependencies; all data is process-local.
 */

export interface MetricsSnapshot {
  counters: {
    sessionsCreated: number;
    sessionsCompleted: number;
    sessionsAborted: number;
    evaluationsCompleted: number;
    evaluationsFailed: number;
    turnsRecorded: number;
  };
  active: { streams: number };
  llm: {
    totalCalls: number;
    avgLatencyMs: number | null;
    maxLatencyMs: number | null;
    totalPromptTokens: number;
    totalCompletionTokens: number;
  };
  fsm: { transitionCounts: Record<string, number> };
  runtime: {
    pid: number;
    uptimeMs: number;
    heapUsedMb: number;
    heapTotalMb: number;
    rssMb: number;
  };
}

const LLM_LATENCY_WINDOW = 100;

export class MetricsService {
  private sessionsCreated = 0;
  private sessionsCompleted = 0;
  private sessionsAborted = 0;
  private evaluationsCompleted = 0;
  private evaluationsFailed = 0;
  private turnsRecorded = 0;
  private activeStreams = 0;
  private llmLatencies: number[] = [];
  private llmPromptTokens = 0;
  private llmCompletionTokens = 0;
  private fsmTransitionCounts: Record<string, number> = {};

  recordSessionCreated(): void { this.sessionsCreated += 1; }
  recordSessionCompleted(): void { this.sessionsCompleted += 1; }
  recordSessionAborted(): void { this.sessionsAborted += 1; }
  recordEvaluationCompleted(): void { this.evaluationsCompleted += 1; }
  recordEvaluationFailed(): void { this.evaluationsFailed += 1; }
  recordTurnRecorded(): void { this.turnsRecorded += 1; }

  recordStreamStart(): void { this.activeStreams += 1; }
  recordStreamEnd(): void { this.activeStreams = Math.max(0, this.activeStreams - 1); }

  recordLlmCall(latencyMs: number, promptTokens: number, completionTokens: number): void {
    this.llmLatencies.push(latencyMs);
    if (this.llmLatencies.length > LLM_LATENCY_WINDOW) {
      this.llmLatencies.shift();
    }
    this.llmPromptTokens += promptTokens;
    this.llmCompletionTokens += completionTokens;
  }

  recordFsmTransition(from: string, to: string): void {
    const key = `${from}→${to}`;
    this.fsmTransitionCounts[key] = (this.fsmTransitionCounts[key] ?? 0) + 1;
  }

  getSnapshot(): MetricsSnapshot {
    const mem = process.memoryUsage();
    const latencies = this.llmLatencies;
    return {
      counters: {
        sessionsCreated: this.sessionsCreated,
        sessionsCompleted: this.sessionsCompleted,
        sessionsAborted: this.sessionsAborted,
        evaluationsCompleted: this.evaluationsCompleted,
        evaluationsFailed: this.evaluationsFailed,
        turnsRecorded: this.turnsRecorded,
      },
      active: { streams: this.activeStreams },
      llm: {
        totalCalls: latencies.length,
        avgLatencyMs: latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null,
        maxLatencyMs: latencies.length > 0 ? Math.max(...latencies) : null,
        totalPromptTokens: this.llmPromptTokens,
        totalCompletionTokens: this.llmCompletionTokens,
      },
      fsm: { transitionCounts: { ...this.fsmTransitionCounts } },
      runtime: {
        pid: process.pid,
        uptimeMs: Math.round(process.uptime() * 1000),
        heapUsedMb: Math.round(mem.heapUsed / 1024 / 1024 * 10) / 10,
        heapTotalMb: Math.round(mem.heapTotal / 1024 / 1024 * 10) / 10,
        rssMb: Math.round(mem.rss / 1024 / 1024 * 10) / 10,
      },
    };
  }
}
