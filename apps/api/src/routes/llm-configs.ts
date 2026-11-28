import type { FastifyInstance } from 'fastify';
import { LlmConfigService, type CreateLlmConfigInput, type UpdateLlmConfigInput } from '@mockforge/config';
import { z } from 'zod';
import { parseBoundary } from '../lib/validate';
import type { LlmFetch } from '@mockforge/llm';

export interface LlmConfigRouteDeps {
  configs: LlmConfigService;
  fetchImpl?: LlmFetch;
}

const idParamsSchema = z.object({ id: z.string().min(1) });

export async function registerLlmConfigRoutes(app: FastifyInstance, deps: LlmConfigRouteDeps): Promise<void> {
  app.post('/api/llm-configs', async (request, reply) => {
    // Deep runtime validation happens inside LlmConfigService (Zod) and is
    // mapped to HTTP 400/409 by the central error handler.
    const view = await deps.configs.create('prefs_singleton', request.body as CreateLlmConfigInput);
    return reply.code(201).send(view);
  });

  app.get('/api/llm-configs', async () => deps.configs.list('prefs_singleton'));

  app.get('/api/llm-configs/:id', async (request) => {
    const { id } = parseBoundary(idParamsSchema, request.params);
    return deps.configs.get(id);
  });

  app.patch('/api/llm-configs/:id', async (request) => {
    const { id } = parseBoundary(idParamsSchema, request.params);
    return deps.configs.update(id, request.body as UpdateLlmConfigInput);
  });

  app.delete('/api/llm-configs/:id', async (request, reply) => {
    const { id } = parseBoundary(idParamsSchema, request.params);
    await deps.configs.remove(id);
    return reply.code(204).send();
  });

  app.post('/api/llm-configs/:id/default', async (request) => {
    const { id } = parseBoundary(idParamsSchema, request.params);
    return deps.configs.setDefault('prefs_singleton', id);
  });

  app.post('/api/llm-configs/:id/validate', async (request) => {
    const { id } = parseBoundary(idParamsSchema, request.params);
    return deps.configs.validateConnectivity(id, { fetchImpl: deps.fetchImpl });
  });
}
