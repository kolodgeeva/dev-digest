import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { EvalCaseFromFindingInput } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { NotFoundError } from '../../platform/errors.js';
import { RUN_RATE_LIMIT } from './constants.js';
import { EvalService } from './service.js';

/**
 * eval module (SPEC-03 — Eval Pipeline).
 *   GET    /agents/:id/eval-cases              → the agent's eval set (AC-5)
 *   POST   /agents/:id/eval-cases              → promote a finding to a case (AC-1..4a)
 *   DELETE /agents/:id/eval-cases/:caseId      → remove a case from the set
 *   POST   /agents/:id/eval-runs                → run the set (AC-6..9, rate-limited)
 *   GET    /agents/:id/eval-runs                → chronological per-case run history (AC-19)
 *   GET    /agents/:id/eval-runs/compare        → two-run side-by-side + delta (AC-20)
 */

const CompareQuery = z.object({ a: z.string().uuid(), b: z.string().uuid() });
const CaseParams = z.object({ id: z.string().uuid(), caseId: z.string().uuid() });

export default async function evalRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = new EvalService(app.container);

  app.get('/agents/:id/eval-cases', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    const cases = await service.listCases(workspaceId, req.params.id);
    if (!cases) throw new NotFoundError('Agent not found');
    return cases;
  });

  app.post(
    '/agents/:id/eval-cases',
    { schema: { params: IdParams, body: EvalCaseFromFindingInput } },
    async (req, reply) => {
      const { workspaceId } = await getContext(app.container, req);
      const result = await service.createCaseFromFinding(
        workspaceId,
        req.params.id,
        req.body.finding_id,
      );
      if (!result) throw new NotFoundError('Agent not found');
      reply.status(result.created ? 201 : 200);
      return result.evalCase;
    },
  );

  app.delete(
    '/agents/:id/eval-cases/:caseId',
    { schema: { params: CaseParams } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      const ok = await service.deleteCase(workspaceId, req.params.id, req.params.caseId);
      if (ok === undefined) throw new NotFoundError('Agent not found');
      if (!ok) throw new NotFoundError('Case not found');
      return { ok: true };
    },
  );

  app.post(
    '/agents/:id/eval-runs',
    { schema: { params: IdParams }, config: { rateLimit: RUN_RATE_LIMIT } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      const run = await service.run(workspaceId, req.params.id);
      if (!run) throw new NotFoundError('Agent not found');
      return run;
    },
  );

  app.get('/agents/:id/eval-runs', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    const history = await service.history(workspaceId, req.params.id);
    if (!history) throw new NotFoundError('Agent not found');
    return history;
  });

  app.get(
    '/agents/:id/eval-runs/compare',
    { schema: { params: IdParams, querystring: CompareQuery } },
    async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      const result = await service.compare(workspaceId, req.params.id, req.query.a, req.query.b);
      if (!result) throw new NotFoundError('Agent not found');
      return result;
    },
  );
}
