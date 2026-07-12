import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { EvalCaseFromFindingInput, EvalCaseInput, EvalCaseEditInput, type EvalOwnerKind } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { NotFoundError } from '../../platform/errors.js';
import { RUN_RATE_LIMIT } from './constants.js';
import { EvalService } from './service.js';

/**
 * eval module (SPEC-03 — Eval Pipeline). Owner-generalized 2026-07-11
 * (AC-31/32/33): the agent-scoped routes below are mirrored 1:1 under
 * `/skills/:id/...` with `ownerKind='skill'` — same service, same shapes.
 *
 *   GET    /agents/:id/eval-cases                       → the agent's eval set (AC-5)
 *   POST   /agents/:id/eval-cases                       → from-finding (AC-1..4a) OR manual create (AC-28)
 *   PUT    /agents/:id/eval-cases/:caseId                → curation edit (AC-25/26/27)
 *   DELETE /agents/:id/eval-cases/:caseId                → remove a case from the set
 *   POST   /agents/:id/eval-cases/:caseId/eval-run       → run ONE case (AC-29/30)
 *   POST   /agents/:id/eval-runs                         → run the whole set (AC-6..9, rate-limited)
 *   GET    /agents/:id/eval-runs                         → chronological per-case run history (AC-19)
 *   GET    /agents/:id/eval-runs/compare                 → two-run side-by-side + delta (AC-20)
 *   GET    /agents/:id/eval-dashboard                    → EvalDashboard (AC-36/37/38)
 *   GET    /eval/dashboard                                → cross-agent summary for `/eval` (AC-36/38)
 *
 *   GET/POST/PUT/DELETE /skills/:id/eval-cases[/:caseId] → same, ownerKind='skill' (AC-31)
 *   POST   /skills/:id/eval-runs                         → run the skill's whole set (AC-32)
 *   POST   /skills/:id/eval-cases/:caseId/eval-run       → run ONE skill case
 *   GET    /skills/:id/eval-dashboard                    → EvalDashboard for the skill (AC-33 metric tiles)
 */

const CompareQuery = z.object({ a: z.string().uuid(), b: z.string().uuid() });
const CaseParams = z.object({ id: z.string().uuid(), caseId: z.string().uuid() });

/** POST .../eval-cases accepts EITHER a from-finding request OR a manual
 *  `EvalCaseInput` body (AC-28) — dispatched in the handler by presence of
 *  `finding_id`. The route resolves the owner from `:id`; a manual body's own
 *  `owner_kind`/`owner_id` fields (if present) are ignored (service.ts always
 *  uses the path-derived owner — Contracts §6 "Route resolves owner from :id"). */
const CreateEvalCaseBody = z.union([EvalCaseFromFindingInput, EvalCaseInput]);

export default async function evalRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const service = new EvalService(app.container);

  /** Registers the full case/run/dashboard surface for one owner kind under
   *  `basePath` (`/agents` or `/skills`) — keeps the agent and skill mirrors
   *  byte-identical (AC-31) instead of duplicating each handler by hand. */
  function registerOwnerRoutes(basePath: '/agents' | '/skills', ownerKind: EvalOwnerKind) {
    const notFoundLabel = ownerKind === 'agent' ? 'Agent not found' : 'Skill not found';

    app.get(`${basePath}/:id/eval-cases`, { schema: { params: IdParams } }, async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      const cases = await service.listCases(workspaceId, ownerKind, req.params.id);
      if (!cases) throw new NotFoundError(notFoundLabel);
      return cases;
    });

    app.post(
      `${basePath}/:id/eval-cases`,
      { schema: { params: IdParams, body: CreateEvalCaseBody } },
      async (req, reply) => {
        const { workspaceId } = await getContext(app.container, req);
        if ('finding_id' in req.body) {
          const result = await service.createCaseFromFinding(workspaceId, ownerKind, req.params.id, req.body.finding_id);
          if (!result) throw new NotFoundError(notFoundLabel);
          reply.status(result.created ? 201 : 200);
          return result.evalCase;
        }
        const evalCase = await service.createCaseManual(workspaceId, ownerKind, req.params.id, req.body);
        if (!evalCase) throw new NotFoundError(notFoundLabel);
        reply.status(201);
        return evalCase;
      },
    );

    app.put(
      `${basePath}/:id/eval-cases/:caseId`,
      { schema: { params: CaseParams, body: EvalCaseEditInput } },
      async (req) => {
        const { workspaceId } = await getContext(app.container, req);
        const evalCase = await service.editCase(workspaceId, ownerKind, req.params.id, req.params.caseId, req.body);
        if (!evalCase) throw new NotFoundError(notFoundLabel);
        return evalCase;
      },
    );

    app.delete(`${basePath}/:id/eval-cases/:caseId`, { schema: { params: CaseParams } }, async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      const ok = await service.deleteCase(workspaceId, ownerKind, req.params.id, req.params.caseId);
      if (ok === undefined) throw new NotFoundError(notFoundLabel);
      if (!ok) throw new NotFoundError('Case not found');
      return { ok: true };
    });

    app.post(
      `${basePath}/:id/eval-cases/:caseId/eval-run`,
      { schema: { params: CaseParams }, config: { rateLimit: RUN_RATE_LIMIT } },
      async (req) => {
        const { workspaceId } = await getContext(app.container, req);
        const result = await service.runSingleCase(workspaceId, ownerKind, req.params.id, req.params.caseId);
        if (!result) throw new NotFoundError(notFoundLabel);
        return result;
      },
    );

    app.post(
      `${basePath}/:id/eval-runs`,
      { schema: { params: IdParams }, config: { rateLimit: RUN_RATE_LIMIT } },
      async (req) => {
        const { workspaceId } = await getContext(app.container, req);
        const run = await service.run(workspaceId, ownerKind, req.params.id);
        if (!run) throw new NotFoundError(notFoundLabel);
        return run;
      },
    );

    app.get(`${basePath}/:id/eval-runs`, { schema: { params: IdParams } }, async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      const history = await service.history(workspaceId, ownerKind, req.params.id);
      if (!history) throw new NotFoundError(notFoundLabel);
      return history;
    });

    app.get(
      `${basePath}/:id/eval-runs/compare`,
      { schema: { params: IdParams, querystring: CompareQuery } },
      async (req) => {
        const { workspaceId } = await getContext(app.container, req);
        const result = await service.compare(workspaceId, ownerKind, req.params.id, req.query.a, req.query.b);
        if (!result) throw new NotFoundError(notFoundLabel);
        return result;
      },
    );

    app.get(`${basePath}/:id/eval-dashboard`, { schema: { params: IdParams } }, async (req) => {
      const { workspaceId } = await getContext(app.container, req);
      const dashboard = await service.dashboardForOwner(workspaceId, ownerKind, req.params.id);
      if (!dashboard) throw new NotFoundError(notFoundLabel);
      return dashboard;
    });
  }

  registerOwnerRoutes('/agents', 'agent');
  registerOwnerRoutes('/skills', 'skill');

  // Cross-agent workspace summary for the `/eval` dashboard route (AC-36/38).
  app.get('/eval/dashboard', async (req) => {
    const { workspaceId } = await getContext(app.container, req);
    return service.workspaceDashboard(workspaceId);
  });
}
