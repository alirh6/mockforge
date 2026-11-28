import cors from '@fastify/cors';
import { ConfigServiceError } from '@mockforge/config';
import { LlmError } from '@mockforge/llm';
import type { PrismaClient } from '@prisma/client';
import type { SecretBox } from '@mockforge/crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { ZodError } from 'zod';
import { AppError } from './errors';
import { registerChatRoutes } from './routes/chat';
import { registerHealthRoutes } from './routes/health';
import { registerLlmConfigRoutes } from './routes/llm-configs';
import { registerMetricsRoutes } from './routes/metrics';
import { registerSessionRoutes } from './routes/sessions';
import { registerTopicRoutes } from './routes/topics';
import { TopicRepository } from './repositories/topic-repository';
import { TopicService } from './services/topic-service';
import { EvaluationService } from './services/evaluation-service';
import { MetricsService } from './services/metrics';
import { SlidingWindowRateLimiter } from './services/rate-limiter';
import { SessionRepository } from './repositories/session-repository';
import { LlmOrchestrator } from './services/llm-orchestrator';
import { SessionService } from './services/session-service';
import { LlmConfigService } from '@mockforge/config';
import type { LlmFetch } from '@mockforge/llm';

export interface AppDeps {
  prisma: PrismaClient;
  secrets: SecretBox;
  /** Injectable transport for tests; defaults to global fetch. */
  fetchImpl?: LlmFetch;
  sleepImpl?: (ms: number) => Promise<void>;
  logger?: boolean | { level: string };
  /** Returns true during the shutdown sequence (readyz → 503). */
  isShuttingDown?: () => boolean;
}

function mapErrorToStatus(error: unknown): { statusCode: number; code: string } {
  if (error instanceof AppError) {
    return { statusCode: error.statusCode, code: error.code };
  }
  if (error instanceof ConfigServiceError) {
    switch (error.code) {
      case 'NOT_FOUND':
        return { statusCode: 404, code: 'NOT_FOUND' };
      case 'VALIDATION_FAILED':
        return { statusCode: 400, code: 'VALIDATION_FAILED' };
      case 'DUPLICATE_LABEL':
        return { statusCode: 409, code: 'DUPLICATE_LABEL' };
      case 'DECRYPTION_FAILED':
        return { statusCode: 500, code: 'DECRYPTION_FAILED' };
    }
  }
  if (error instanceof LlmError) {
    return { statusCode: 502, code: 'LLM_UPSTREAM_ERROR' };
  }
  if (error instanceof ZodError) {
    return { statusCode: 400, code: 'VALIDATION_FAILED' };
  }
  const statusCode = typeof (error as { statusCode?: unknown }).statusCode === 'number'
    ? (error as { statusCode: number }).statusCode
    : 500;
  return { statusCode, code: statusCode < 500 ? 'BAD_REQUEST' : 'INTERNAL' };
}

/** Builds the Fastify application with all services wired via DI. */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: deps.logger ?? false,
    bodyLimit: 1_048_576,
  });

  await app.register(cors, { origin: true });

  const configs = new LlmConfigService({ prisma: deps.prisma, secrets: deps.secrets });
  const topicRepository = new TopicRepository(deps.prisma);
  const topics = new TopicService(topicRepository);
  const sessionRepository = new SessionRepository(deps.prisma);
  const orchestrator = new LlmOrchestrator({
    prisma: deps.prisma,
    secrets: deps.secrets,
    fetchImpl: deps.fetchImpl,
    sleepImpl: deps.sleepImpl,
  });
  const evaluations = new EvaluationService({ prisma: deps.prisma, topics, orchestrator });
  const sessions = new SessionService({ sessions: sessionRepository, topics: topicRepository, prisma: deps.prisma });
  const metrics = new MetricsService();

  // Production-grade rate limiters: per-IP sliding window
  const chatLimiter = new SlidingWindowRateLimiter(10, 60_000);
  const sessionLimiter = new SlidingWindowRateLimiter(30, 60_000);

  app.setErrorHandler((error, request, reply) => {
    const mapped = mapErrorToStatus(error);
    if (mapped.statusCode >= 500) {
      request.log.error({ err: error }, 'unhandled request failure');
    }
    const details =
      error instanceof AppError
        ? error.details
        : error instanceof ZodError
          ? error.flatten()
          : error instanceof ConfigServiceError
            ? error.details
            : undefined;
    const message = mapped.statusCode >= 500 && !(error instanceof AppError) && !(error instanceof ConfigServiceError)
      ? 'Internal server error.'
      : error instanceof LlmError
        ? `LLM upstream failure (${error.code}).`
        : error instanceof Error
          ? error.message
          : 'Request failed.';
    return reply.code(mapped.statusCode).send({
      statusCode: mapped.statusCode,
      code: mapped.code,
      message,
      ...(details !== undefined ? { details } : {}),
    });
  });

  app.setNotFoundHandler((_request, reply) => {
    return reply.code(404).send({ statusCode: 404, code: 'NOT_FOUND', message: 'Route not found.' });
  });

  app.addHook('onClose', async () => {
    await deps.prisma.$disconnect();
  });

  await app.register(registerHealthRoutes, { prisma: deps.prisma, isShuttingDown: deps.isShuttingDown ?? (() => false) });
  await app.register(registerMetricsRoutes, { prisma: deps.prisma, metrics });
  await app.register(registerLlmConfigRoutes, { configs, fetchImpl: deps.fetchImpl });
  await app.register(registerTopicRoutes, { topics });
  await app.register(registerSessionRoutes, { sessions, evaluations, sessionLimiter, metrics });
  await app.register(registerChatRoutes, { sessions, topics, orchestrator, chatLimiter, metrics });

  return app;
}
