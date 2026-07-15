import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { RunRequest } from '@devdigest/shared';
import type { RunEvent } from '@devdigest/shared';
import { getContext } from '../_shared/context.js';
import { IdParams } from '../_shared/schemas.js';
import { NotFoundError } from '../../platform/errors.js';
import { ReviewService } from './service.js';

/**
 * reviews module.
 *   POST   /pulls/:id/review  {agentId} | {agentIds} | {all:true}  → run review(s); returns runs
 *   GET    /runs/:id/events                            → SSE stream of RunEvent (replay-first)
 *   GET    /runs/:id/trace                             → the single-document RunTrace
 *   GET    /runs/:id/outcome                           → concise RunOutcomeDto (verdict + findings)
 *   GET    /pulls/:id/reviews                          → persisted reviews + findings for a PR
 *   POST   /findings/:id/(accept|dismiss|reply)         → finding actions
 *   GET    /multi-agent-runs/latest                     → id of the workspace's most recent run
 *   GET    /multi-agent-runs/:id                        → a persisted multi-agent run + members
 *   POST   /pulls/:id/agent-estimates {agentIds}        → pre-run per-agent time/cost estimates
 *   POST   /multi-agent-runs/:id/cancel-all             → cancel every in-flight member run
 *
 * These are general-purpose, id-keyed endpoints. External callers (the MCP
 * server) orchestrate them — resolve owner/name + PR number to ids, POST a
 * review, then poll /runs/:id/outcome — rather than the API exposing a
 * bespoke MCP aggregate.
 */
const FINDING_ACTIONS = ['accept', 'dismiss', 'reply'] as const;

/** Body for the `reply` finding action — the only action that carries a body. */
const ReplyActionBody = z.object({ reply: z.string().min(1) });

/** Body for the per-agent estimate endpoint. */
const AgentEstimatesBody = z.object({ agentIds: z.array(z.string()) });

export default async function reviewsRoutes(appBase: FastifyInstance) {
  const app = appBase.withTypeProvider<ZodTypeProvider>();
  const { container } = app;
  const service = new ReviewService(container);

  // ---- Run a review (manual trigger) -------------------------------
  // Tight per-route limit: each call can fan out to expensive LLM runs.
  // Body stays a tolerant manual parse (both fields optional; empty body is OK).
  app.post(
    '/pulls/:id/review',
    { schema: { params: IdParams }, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
    const { workspaceId } = await getContext(container, req);
    const body = RunRequest.parse(req.body ?? {});
    const targets = await service.resolveTargets(workspaceId, {
      ...(body.agentId !== undefined ? { agentId: body.agentId } : {}),
      ...(body.all !== undefined ? { all: body.all } : {}),
      ...(body.agentIds !== undefined ? { agentIds: body.agentIds } : {}),
    });
    const { runs, reviews, multi_agent_run_id } = await service.runReview(
      workspaceId,
      req.params.id,
      targets,
      req.log,
    );
    return { pr_id: req.params.id, runs, reviews, multi_agent_run_id };
  });

  // ---- SSE: live run events (replay buffer first, then live; ends on done) -
  // No rate limit: SSE is one long-lived connection, not burst traffic.
  app.get(
    '/runs/:id/events',
    { schema: { params: IdParams }, config: { rateLimit: false } },
    async (req, reply) => {
    await getContext(container, req);
    const runId = req.params.id;

    reply.sse(
      (async function* () {
        // Bridge the in-memory RunBus to an async iterator the SSE plugin drains.
        const queue: RunEvent[] = [];
        let resolve: (() => void) | null = null;
        let done = false;

        const unsubscribe = container.runBus.subscribe(runId, (e) => {
          queue.push(e);
          resolve?.();
        });
        const offDone = container.runBus.onDone(runId, () => {
          done = true;
          resolve?.();
        });

        try {
          while (true) {
            if (queue.length === 0) {
              if (done) break;
              await new Promise<void>((r) => (resolve = r));
              resolve = null;
              continue;
            }
            const e = queue.shift()!;
            yield {
              id: String(e.seq),
              event: e.kind,
              data: JSON.stringify(e),
            };
          }
        } finally {
          unsubscribe();
          offDone();
        }
      })(),
    );
  });

  // ---- Active (in-flight) runs for a PR (server source of truth) ----------
  app.get('/pulls/:id/runs/active', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return service.activeRuns(workspaceId, req.params.id);
  });

  // ---- All runs for a PR (any status; the run history, incl. failures) -----
  app.get('/pulls/:id/runs', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return service.listRuns(workspaceId, req.params.id);
  });

  // ---- Delete one run from the history (+ its trace) ----------------------
  app.delete('/runs/:id', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    const ok = await service.deleteRun(workspaceId, req.params.id);
    return { ok };
  });

  // ---- Cancel an in-flight run --------------------------------------------
  app.post('/runs/:id/cancel', { schema: { params: IdParams } }, async (req) => {
    await getContext(container, req);
    await service.cancelRun(req.params.id);
    return { ok: true };
  });

  // ---- Run trace (single document; A5 enriches with multi-agent/stats) ----
  app.get('/runs/:id/trace', { schema: { params: IdParams } }, async (req) => {
    await getContext(container, req);
    const trace = await service.getRunTrace(req.params.id);
    if (!trace) throw new NotFoundError('Run trace not found');
    return trace;
  });

  // ---- Concise run outcome by run id (MCP get_findings) -------------------
  app.get('/runs/:id/outcome', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    const outcome = await service.runOutcome(workspaceId, req.params.id);
    if (!outcome) {
      throw new NotFoundError(
        `Run "${req.params.id}" not found — run an agent first with run_agent_on_pr`,
      );
    }
    return outcome;
  });

  // ---- Reads --------------------------------------------------------------
  app.get('/pulls/:id/reviews', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    return service.reviewsForPull(workspaceId, req.params.id);
  });

  // ---- Delete a whole review run (one agent's pass) + its findings --------
  app.delete('/reviews/:id', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    const ok = await service.deleteReview(workspaceId, req.params.id);
    if (!ok) throw new NotFoundError('Review not found');
    return { ok: true };
  });

  // ---- Finding actions (accept / dismiss / reply) -------------------------
  for (const action of FINDING_ACTIONS) {
    app.post(
      `/findings/:id/${action}`,
      { schema: { params: IdParams, ...(action === 'reply' ? { body: ReplyActionBody } : {}) } },
      async (req) => {
        const { workspaceId } = await getContext(container, req);
        const reply = action === 'reply' ? (req.body as z.infer<typeof ReplyActionBody>).reply : undefined;
        const result = await service.actOnFinding(workspaceId, req.params.id, action, reply);
        return result;
      },
    );
  }

  // ---- Multi-agent runs (SPEC-04) -----------------------------------------

  // ---- The most recent multi-agent run in the workspace, if any -----------
  // (static route — must stay registered ahead of the `:id` route below so
  // "latest" is never captured as an id; find-my-way also prioritizes static
  // segments over parametric ones regardless of order, but keep this order
  // for readability.)
  app.get('/multi-agent-runs/latest', async (req) => {
    const { workspaceId } = await getContext(container, req);
    const id = await service.getLatestMultiAgentRunId(workspaceId);
    return { id: id ?? null };
  });

  // ---- A persisted multi-agent run: members + the disagreement block ------
  app.get('/multi-agent-runs/:id', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    const run = await service.getMultiAgentRun(workspaceId, req.params.id);
    if (!run) throw new NotFoundError('Multi-agent run not found');
    return run;
  });

  // ---- Pre-run per-agent time/cost estimates (Configure page + PR picker) --
  app.post(
    '/pulls/:id/agent-estimates',
    { schema: { params: IdParams, body: AgentEstimatesBody } },
    async (req) => {
      const { workspaceId } = await getContext(container, req);
      return service.estimatesForAgents(workspaceId, req.body.agentIds);
    },
  );

  // ---- Cancel every in-flight member run of a multi-agent run --------------
  app.post('/multi-agent-runs/:id/cancel-all', { schema: { params: IdParams } }, async (req) => {
    const { workspaceId } = await getContext(container, req);
    await service.cancelAllForMultiAgentRun(workspaceId, req.params.id);
    return { ok: true };
  });
}
