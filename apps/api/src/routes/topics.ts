import { difficultySchema, trackSchema } from '@mockforge/contracts';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parseBoundary } from '../lib/validate';
import { notFoundError } from '../errors';
import type { TopicService } from '../services/topic-service';

export interface TopicRouteDeps {
  topics: TopicService;
}

const listQuerySchema = z.object({
  track: trackSchema.optional(),
  difficulty: difficultySchema.optional(),
});

const slugParamsSchema = z.object({ slug: z.string().min(1) });

export async function registerTopicRoutes(app: FastifyInstance, deps: TopicRouteDeps): Promise<void> {
  app.get('/api/topics', async (request) => {
    const query = parseBoundary(listQuerySchema, request.query);
    return deps.topics.list(query);
  });

  app.get('/api/topics/:slug', async (request) => {
    const { slug } = parseBoundary(slugParamsSchema, request.params);
    const topic = await deps.topics.bySlug(slug);
    if (topic === null) {
      throw notFoundError(`Topic '${slug}'`);
    }
    return topic;
  });
}
