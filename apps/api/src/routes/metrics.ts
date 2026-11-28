import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { MetricsService } from '../services/metrics';

export interface MetricsRouteDeps {
  prisma: PrismaClient;
  metrics: MetricsService;
}

export async function registerMetricsRoutes(app: FastifyInstance, deps: MetricsRouteDeps): Promise<void> {
  app.get('/api/metrics', async () => {
    const [sessionCounts, turnCount, evalCounts, phaseCounts] = await Promise.all([
      deps.prisma.interviewSession.groupBy({ by: ['status'], _count: { _all: true } }),
      deps.prisma.turn.count(),
      deps.prisma.evaluation.groupBy({ by: ['status'], _count: { _all: true } }),
      deps.prisma.interviewSession.groupBy({ by: ['phase'], _count: { _all: true } }),
    ]);

    const toRecord = (rows: Array<{ status?: string; phase?: string; _count: { _all: number } }>, key: 'status' | 'phase') => {
      const out: Record<string, number> = {};
      for (const row of rows) {
        const k = key === 'status' ? (row.status ?? 'unknown') : (row.phase ?? 'unknown');
        out[k] = row._count._all;
      }
      return out;
    };

    const snapshot = deps.metrics.getSnapshot();
    return {
      sessions: toRecord(sessionCounts, 'status'),
      turns: { total: turnCount },
      evaluations: toRecord(evalCounts, 'status'),
      phases: toRecord(phaseCounts, 'phase'),
      metrics: snapshot,
    };
  });
}
