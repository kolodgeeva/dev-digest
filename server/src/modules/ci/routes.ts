import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { CiExportInput } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { CiService } from './service.js';

/**
 * `ci` module — Export to CI (SPEC-04).
 *   POST /agents/:id/export-ci  → generate (+ optionally install) the CI bundle
 *   GET  /agents/:id/ci         → this agent's installations + run history (CI tab)
 *   GET  /ci/runs               → workspace-wide ingested runs (CI Runs page)
 *   POST /ci/refresh            → the ONLY ingest trigger (manual, user-initiated — AC-30a)
 *
 * "Fail CI on" reuses the EXISTING `PUT /agents/:id` (`ci_fail_on`) — no new
 * endpoint here (AC-23).
 */

const RefreshBody = z.object({
  /** Narrow the refresh to one agent's installations; omit to refresh every
   *  installation in the workspace. */
  agent_id: z.string().uuid().optional(),
});

const RunsQuery = z.object({
  agent_id: z.string().uuid().optional(),
});

export default async function ciRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = new CiService(app.container);

  app.post(
    '/agents/:id/export-ci',
    { schema: { params: IdParams, body: CiExportInput } },
    async (req, reply) => {
      const { workspaceId } = await getContext(app.container, req);
      const result = await service.exportCi(workspaceId, req.params.id, req.body);
      reply.status(201);
      return result;
    },
  );

  app.get('/agents/:id/ci', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    const [installations, runs] = await Promise.all([
      service.listInstallations(workspaceId, req.params.id),
      service.listRuns(workspaceId, req.params.id),
    ]);
    return { installations, runs };
  });

  app.get('/ci/runs', { schema: { querystring: RunsQuery } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return service.listRuns(workspaceId, req.query.agent_id);
  });

  app.post('/ci/refresh', { schema: { body: RefreshBody } }, async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    const runs = await service.refreshCi(workspaceId, req.body.agent_id);
    return { runs };
  });
}
