import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parseBoundary } from '../lib/validate';
import type { SessionService } from '../services/session-service';
import type { EvaluationService } from '../services/evaluation-service';
import type { SlidingWindowRateLimiter } from '../services/rate-limiter';
import type { MetricsService } from '../services/metrics';

export interface SessionRouteDeps {
  sessions: SessionService;
  evaluations: EvaluationService;
  sessionLimiter: SlidingWindowRateLimiter;
  metrics: MetricsService;
}

const idParamsSchema = z.object({ id: z.string().min(1) });

function checkRateLimit(
  limiter: SlidingWindowRateLimiter,
  ip: string,
): { statusCode: number; code: string; message: string; retryAfterSec: number } | null {
  const rl = limiter.check(ip);
  if (rl.allowed) return null;
  return { statusCode: 429, code: 'RATE_LIMITED', message: 'Too many requests. Retry later.', retryAfterSec: Math.ceil(rl.retryAfterMs / 1000) };
}

export async function registerSessionRoutes(app: FastifyInstance, deps: SessionRouteDeps): Promise<void> {
  app.post('/api/sessions', async (request, reply) => {
    const limited = checkRateLimit(deps.sessionLimiter, request.ip);
    if (limited !== null) {
      return reply.code(limited.statusCode).header('Retry-After', String(limited.retryAfterSec)).send(limited);
    }
    const view = await deps.sessions.createSession(request.body);
    deps.metrics.recordSessionCreated();
    return reply.code(201).send(view);
  });

  app.get('/api/sessions', async () => deps.sessions.listSessions());

  app.get('/api/sessions/:id', async (request) => {
    const { id } = parseBoundary(idParamsSchema, request.params);
    return deps.sessions.getSession(id);
  });

  app.post('/api/sessions/:id/turns', async (request, reply) => {
    const { id } = parseBoundary(idParamsSchema, request.params);
    const turn = await deps.sessions.appendUserTurn(id, request.body);
    return reply.code(201).send(turn);
  });

  app.post('/api/sessions/:id/finish', async (request) => {
    const { id } = parseBoundary(idParamsSchema, request.params);
    const view = await deps.sessions.finishSession(id, request.body);
    if (view.status === 'COMPLETED') {
      deps.metrics.recordSessionCompleted();
      const run = await deps.evaluations.runForSession(id);
      if (run.status === 'COMPLETED') deps.metrics.recordEvaluationCompleted();
      else if (run.status === 'FAILED') deps.metrics.recordEvaluationFailed();
      const finalView = await deps.sessions.getSession(id);
      return { ...finalView, evaluationStatus: run.status, evaluationScore: run.overallScore };
    }
    if (view.status === 'ABORTED') deps.metrics.recordSessionAborted();
    return { ...view, evaluationStatus: null, evaluationScore: null };
  });

  app.post('/api/sessions/:id/evaluate', async (request) => {
    const { id } = parseBoundary(idParamsSchema, request.params);
    const run = await deps.evaluations.runForSession(id);
    const evaluation = await deps.evaluations.getForSession(id);
    return { run, evaluation };
  });

  app.get('/api/sessions/:id/evaluation', async (request, reply) => {
    const { id } = parseBoundary(idParamsSchema, request.params);
    const evaluation = await deps.evaluations.getForSession(id);
    if (evaluation === null) {
      return reply.code(404).send({ statusCode: 404, code: 'NOT_FOUND', message: 'No evaluation exists for this session.' });
    }
    return { exists: true, evaluation };
  });
}
