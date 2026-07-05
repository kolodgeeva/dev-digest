import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { GetBriefResponse, RecomputeBriefResponse } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { BriefService } from './service.js';

/**
 * Brief module routes.
 *   GET  /pulls/:id/brief           → read stored brief record (zero LLM)
 *   POST /pulls/:id/brief/recompute → compute + persist + return (one LLM call)
 *
 * Response envelopes are `.parse()`d inline (same pattern as intent/blast routes).
 */
export default async function briefRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = new BriefService(app.container);

  // ---- Read stored brief (no LLM call) ------------------------------------
  app.get('/pulls/:id/brief', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    const record = await service.get(workspaceId, req.params.id);
    return GetBriefResponse.parse(record);
  });

  // ---- Recompute brief (one structured LLM call; tight rate limit) ---------
  app.post(
    '/pulls/:id/brief/recompute',
    {
      schema: { params: IdParams },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      const result = await service.recompute(workspaceId, req.params.id, req.log);
      return RecomputeBriefResponse.parse(result);
    },
  );
}
