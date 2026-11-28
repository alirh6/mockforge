import type { FastifyInstance, FastifyReply } from 'fastify';
import { LlmError } from '@mockforge/llm';
import type { SessionService } from '../services/session-service';
import type { LlmOrchestrator } from '../services/llm-orchestrator';
import type { TopicService } from '../services/topic-service';
import type { SlidingWindowRateLimiter } from '../services/rate-limiter';
import type { MetricsService } from '../services/metrics';
import { z } from 'zod';
import { conflictError, validationError } from '../errors';
import { parseBoundary } from '../lib/validate';
import { sanitizeTranscript } from '../lib/sanitize';

export interface ChatRouteDeps {
  sessions: SessionService;
  topics: TopicService;
  orchestrator: LlmOrchestrator;
  chatLimiter: SlidingWindowRateLimiter;
  metrics: MetricsService;
}

const idParamsSchema = z.object({ id: z.string().min(1) });

const HEARTBEAT_INTERVAL_MS = 15_000;

/**
 * POST /api/sessions/:id/chat/stream — the Phase 2 SSE endpoint.
 *
 * Request body: { message?: string }. An omitted/empty message is only valid
 * for a session with zero turns (the interviewer opens the drill); afterwards
 * a candidate message is required.
 *
 * SSE events (data: JSON):
 *   { type: 'delta',  text }                           — assistant content chunk
 *   { type: 'status', event, configId, label, reason } — failover / skipped config
 *   { type: 'done',   turnIndex, usage, usageEstimated, model, configId, sessionId }
 *   { type: 'error',  code, message, partial? }
 */
export async function registerChatRoutes(app: FastifyInstance, deps: ChatRouteDeps): Promise<void> {
  app.post('/api/sessions/:id/chat/stream', async (request, reply) => {
    // Phase 6: per-IP rate limiting on the expensive SSE endpoint
    const rl = deps.chatLimiter.check(request.ip);
    if (!rl.allowed) {
      return reply.code(429).header('Retry-After', Math.ceil(rl.retryAfterMs / 1000)).send({
        statusCode: 429,
        code: 'RATE_LIMITED',
        message: 'Too many requests. Retry later.',
      });
    }

    const { id } = parseBoundary(idParamsSchema, request.params);
    const body = parseBoundary(z.object({ message: z.string().max(100_000).optional() }), request.body);

    const session = await deps.sessions.getSession(id);
    if (session.status !== 'CREATED' && session.status !== 'IN_PROGRESS') {
      throw conflictError(`Session is ${session.status}; the interview cannot continue.`);
    }

    const message = body.message?.trim();
    if (message !== undefined && message.length > 0) {
      await deps.sessions.appendUserTurn(id, { message: sanitizeTranscript(message) });
    } else if (session.turns.length > 0) {
      throw validationError('The interview has opened; send your answer as `message`.');
    }
    const wasCreated = session.status === 'CREATED';
    const prevPhase = session.phase;

    const fresh = await deps.sessions.getSession(id);
    const topic = fresh.topic !== null ? await deps.topics.byId(fresh.topic.id) : null;
    const messages = deps.sessions.buildLlmMessages(fresh, topic);

    // Phase 6: track FSM transitions in the metrics service
    if (fresh.phase !== prevPhase) {
      deps.metrics.recordFsmTransition(prevPhase, fresh.phase);
    }
    deps.metrics.recordTurnRecorded();

    await streamInterviewerTurn(reply, deps, id, messages, wasCreated, fresh.phase);
  });
}

/** Hijacks the reply and pipes orchestrator events to the client as SSE. */
async function streamInterviewerTurn(
  reply: FastifyReply,
  deps: ChatRouteDeps,
  sessionId: string,
  messages: ReturnType<SessionService['buildLlmMessages']>,
  wasCreated: boolean,
  phase: string,
): Promise<void> {
  const upstream = new AbortController();
  reply.hijack();
  const raw = reply.raw;

  raw.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });

  let finished = false;
  const heartbeat = setInterval(() => {
    if (!finished && raw.writable) {
      raw.write(': ping\n\n');
    }
  }, HEARTBEAT_INTERVAL_MS);

  const finish = (): void => {
    if (finished) {
      return;
    }
    finished = true;
    clearInterval(heartbeat);
    try {
      raw.end();
    } catch {
      // socket already gone
    }
  };

  raw.on('close', () => {
    if (!finished) {
      upstream.abort(new Error('client disconnected'));
    }
  });

  const writeEvent = (payload: Record<string, unknown>): void => {
    if (!finished && raw.writable) {
      raw.write(`data: ${JSON.stringify(payload)}\n\n`);
    }
  };

  let assistantContent = '';
  let finalUsage: { promptTokens: number; completionTokens: number; estimated: boolean } | null = null;
  let finalModel: string | null = null;
  let finalFinishReason: string | null = null;
  let usedConfigId: string | null = null;
  let usedLabel: string | null = null;
  let errorCode = 'UPSTREAM_ERROR';
  let errorMessage = 'The interviewer could not be reached.';

  // Phase 6: LLM call latency tracking
  const streamStart = performance.now();
  let firstDeltaAt: number | null = null;
  deps.metrics.recordStreamStart();

  try {
    for await (const event of deps.orchestrator.stream({ messages, signal: upstream.signal })) {
      switch (event.type) {
        case 'delta': {
          if (firstDeltaAt === null) {
            firstDeltaAt = performance.now();
            deps.metrics.recordLlmCall(0, 0, 0); // placeholder — updated on done
          }
          assistantContent += event.content;
          writeEvent({ type: 'delta', text: event.content });
          break;
        }
        case 'status': {
          writeEvent({
            type: 'status',
            event: event.event,
            configId: event.configId,
            label: event.label,
            reason: event.reason,
          });
          break;
        }
        case 'done': {
          const latencyMs = Math.round(performance.now() - streamStart);
          deps.metrics.recordLlmCall(
            latencyMs,
            event.usage.promptTokens,
            event.usage.completionTokens,
          );
          finalUsage = event.usage;
          finalModel = event.model;
          finalFinishReason = event.finishReason;
          usedConfigId = event.configId;
          usedLabel = event.label;
          break;
        }
        case 'error': {
          errorCode = event.error.code;
          errorMessage = event.error.message;
          break;
        }
      }
    }
  } catch (cause) {
    const error = cause instanceof LlmError ? cause : new LlmError('UNREACHABLE', 'Interview stream failed');
    errorCode = error.code;
    errorMessage = error.message;
  }

  if (upstream.signal.aborted) {
    // Client disconnected mid-stream: persist the partial answer, no more writes.
    if (assistantContent.length > 0 && finalUsage !== null) {
      await deps.sessions.recordAssistantTurn(sessionId, {
        content: assistantContent,
        model: finalModel ?? 'unknown',
        finishReason: 'client_disconnected',
        usage: finalUsage,
        attempts: 1,
        phase,
      });
      if (wasCreated) {
        await deps.sessions.markSessionInProgress(sessionId);
      }
    }
    finish();
    return;
  }

  if (finalUsage !== null && assistantContent.length > 0) {
    const turn = await deps.sessions.recordAssistantTurn(sessionId, {
      content: assistantContent,
      model: finalModel ?? 'unknown',
      finishReason: finalFinishReason ?? 'stop',
      usage: finalUsage,
      attempts: 1,
      phase,
    });
    if (wasCreated) {
      await deps.sessions.markSessionInProgress(sessionId);
    }
    writeEvent({
      type: 'done',
      turnIndex: turn?.turnIndex ?? null,
      usage: { promptTokens: finalUsage.promptTokens, completionTokens: finalUsage.completionTokens },
      usageEstimated: finalUsage.estimated,
      model: finalModel,
      configId: usedConfigId,
      label: usedLabel,
      sessionId,
    });
  } else if (assistantContent.length > 0) {
    // Mid-stream failure: content streamed but no completion event arrived.
    await deps.sessions.recordAssistantTurn(sessionId, {
      content: assistantContent,
      model: finalModel ?? 'unknown',
      finishReason: 'interrupted',
      usage: { promptTokens: 0, completionTokens: 0, estimated: true },
      attempts: 1,
      phase,
    });
    writeEvent({ type: 'error', code: errorCode, message: errorMessage, partial: true });
  } else {
    writeEvent({ type: 'error', code: errorCode, message: errorMessage });
  }

  deps.metrics.recordStreamEnd();
  finish();
}
