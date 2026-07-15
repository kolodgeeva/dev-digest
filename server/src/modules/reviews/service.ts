import type { Container } from '../../platform/container.js';
import type {
  DisagreementGroup,
  FindingActionKind,
  FindingCategory,
  PerAgentEstimate,
  RunEventKind,
  RunTrace,
  Severity,
} from '@devdigest/shared';
import { AppError, NotFoundError } from '../../platform/errors.js';
import type { AgentRow } from '../../db/rows.js';
import { ReviewRepository } from './repository.js';
import {
  type ReviewDto,
  type ReviewDtoFinding,
  type RunOutcomeDto,
  type MultiAgentRunRecordDto,
  toMultiAgentRunRecordDto,
} from './helpers.js';
import { ReviewRunExecutor, type Logger } from './run-executor.js';
import { actOnFinding as actOnFindingImpl } from './findings.js';
import { reviewToDto, toRunOutcomeDto } from './helpers.js';
import { buildPerAgentEstimate, type RunHistorySample } from './estimate.js';
import { buildDisagreementGroups, type DisagreementAgent, type GroupableFinding } from './grouping.js';

// Re-export DTO types + converters for backward-compatible imports from
// './service.js' (these previously lived here; logic now in ./helpers.ts).
export { findingRowToDto, reviewToDto } from './helpers.js';
export type { ReviewDto, ReviewDtoFinding } from './helpers.js';

/**
 * Review service (the core). Orchestrates:
 *   diff → assemblePrompt(system + repo-map + diff)
 *        → llm.completeStructured({ schema: Review }) (single-pass)
 *        → groundFindings(...) (citation gate — drops findings off the diff)
 *        → persist reviews + kept findings (+ grounding summary)
 *   while streaming RunEvents over container.runBus, and on completion writing
 *   the whole log as ONE RunTrace doc + an agent_runs row.
 *
 * Also: the finding accept/dismiss actions. The bulky run execution lives in
 * run-executor; this class keeps the public method surface.
 */
export class ReviewService {
  private repo: ReviewRepository;
  private agents: Container['agentsRepo'];
  private executor: ReviewRunExecutor;

  constructor(private container: Container) {
    this.repo = new ReviewRepository(container.db);
    this.agents = container.agentsRepo;
    this.executor = new ReviewRunExecutor(container, this.repo, this.agents);
  }

  // ===========================================================================
  // Run a review for one or all enabled agents on a PR.
  // ===========================================================================

  /**
   * Resolve which agents to run. `all` → all enabled agents; `agentIds` → an
   * arbitrary workspace-scoped subset (every id must resolve, else reject with
   * NO runs started); else a single `agentId`.
   */
  async resolveTargets(
    workspaceId: string,
    opts: { agentId?: string; all?: boolean; agentIds?: string[] },
  ): Promise<AgentRow[]> {
    if (opts.all) return this.agents.listEnabled(workspaceId);
    if (opts.agentIds) {
      if (opts.agentIds.length === 0) {
        throw new AppError('invalid_run_request', 'agentIds must not be empty', 400);
      }
      const resolved: AgentRow[] = [];
      for (const id of opts.agentIds) {
        const agent = await this.agents.getById(workspaceId, id);
        if (!agent) throw new NotFoundError(`Agent not found: ${id}`);
        resolved.push(agent);
      }
      return resolved;
    }
    if (opts.agentId) {
      const agent = await this.agents.getById(workspaceId, opts.agentId);
      if (!agent) throw new NotFoundError('Agent not found');
      return [agent];
    }
    throw new AppError('invalid_run_request', 'Provide agentId, agentIds, or all:true', 400);
  }

  /** Delete a whole review run (one agent's pass) + its findings (cascade). */
  async deleteReview(workspaceId: string, reviewId: string): Promise<boolean> {
    return this.repo.deleteReview(workspaceId, reviewId);
  }

  // ===========================================================================
  // Concise run outcome — consumed via GET /runs/:id/outcome (the MCP server
  // polls it after starting a run through POST /pulls/:id/review).
  // ===========================================================================

  /** Concise outcome of one run by id (verdict + findings); undefined if unknown. */
  async runOutcome(workspaceId: string, runId: string): Promise<RunOutcomeDto | undefined> {
    const run = await this.repo.getRunById(workspaceId, runId);
    if (!run) return undefined;
    const reviewData = await this.repo.reviewForRun(runId);
    return toRunOutcomeDto(runId, run, reviewData?.review, reviewData?.findings ?? []);
  }

  /** In-flight runs for a PR (server-side source of truth, survives reload). */
  async activeRuns(workspaceId: string, prId: string) {
    return this.repo.activeRunsForPull(workspaceId, prId);
  }

  /** All runs for a PR (any status), newest first — the run history (incl. failures). */
  async listRuns(workspaceId: string, prId: string) {
    return this.repo.listRunsForPull(workspaceId, prId);
  }

  /** Delete one run from the history (+ its trace). */
  async deleteRun(workspaceId: string, runId: string): Promise<boolean> {
    return this.repo.deleteAgentRun(workspaceId, runId);
  }

  /**
   * Cancel an in-flight run. Signals a live runner to stop at its next
   * checkpoint AND marks the DB row cancelled + completes the bus immediately —
   * so cancel also works for ORPHANED runs (whose background process died on a
   * server restart) where signalling alone would do nothing.
   */
  async cancelRun(runId: string): Promise<void> {
    this.publish(runId, 'info', 'Cancellation requested — stopping…');
    this.container.runBus.cancel(runId);
    await this.repo.cancelRunIfRunning(runId);
    this.container.runBus.complete(runId);
  }

  /** Reap runs left 'running' by a previous (now-dead) process. Called on boot. */
  async reapStaleRuns(): Promise<number> {
    return this.repo.reapStaleRunningRuns();
  }

  /**
   * Run a review for each target agent. Each agent gets its own runId
   * (= agent_runs.id) created up-front so the SSE route can be subscribed
   * before/while the run progresses. A partial failure in one agent does not
   * abort the others.
   */
  async runReview(
    workspaceId: string,
    prId: string,
    targets: AgentRow[],
    logger?: Logger,
  ): Promise<{
    runs: { run_id: string; agent_id: string; agent_name: string }[];
    reviews: ReviewDto[];
    multi_agent_run_id: string | null;
  }> {
    const pull = await this.repo.getPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');
    const repo = await this.repo.getRepo(pull.repoId);
    if (!repo) throw new NotFoundError('Repo not found');

    // 2+ agents in one submission are grouped under a single `multi_agent_runs`
    // parent (SPEC-04). Exactly one agent keeps the existing single-agent path
    // (no parent) — the executor's fan-out loop below is unchanged either way.
    const multiAgentRunId =
      targets.length >= 2 ? await this.repo.createMultiAgentRun({ workspaceId, prId }) : null;

    // Create the agent_run rows up front so a runId is available IMMEDIATELY —
    // the client persists these in global state and subscribes to the SSE
    // stream. The actual (slow) review runs in the background below.
    const runs: { run_id: string; agent_id: string; agent_name: string }[] = [];
    const jobs: { agent: AgentRow; runId: string }[] = [];
    for (const agent of targets) {
      const runId = await this.repo.createAgentRun({
        workspaceId,
        agentId: agent.id,
        prId,
        provider: agent.provider,
        model: agent.model,
      });
      if (multiAgentRunId) {
        await this.repo.linkAgentRunToMulti(runId, multiAgentRunId);
      }
      runs.push({ run_id: runId, agent_id: agent.id, agent_name: agent.name });
      jobs.push({ agent, runId });
    }

    // Fire-and-forget: the HTTP response returns now with the runIds; reviews
    // are persisted as each agent finishes and the client refetches on SSE done.
    void this.executor.executeRuns(workspaceId, pull, repo, jobs, logger).catch((err) => {
      logger?.error({ prId, err: (err as Error).message }, 'review: background execution crashed');
    });

    return { runs, reviews: [], multi_agent_run_id: multiAgentRunId };
  }

  private publish(runId: string, kind: RunEventKind, msg: string, data?: unknown) {
    return this.container.runBus.publish(runId, kind, msg, data);
  }

  // ===========================================================================
  // Finding actions
  // ===========================================================================

  async actOnFinding(
    workspaceId: string,
    findingId: string,
    action: FindingActionKind,
    reply?: string,
  ): Promise<{ finding: ReviewDtoFinding }> {
    return actOnFindingImpl(this.repo, workspaceId, findingId, action, reply);
  }

  // ===========================================================================
  // Reads
  // ===========================================================================

  async reviewsForPull(workspaceId: string, prId: string): Promise<ReviewDto[]> {
    const pull = await this.repo.getPull(workspaceId, prId);
    if (!pull) throw new NotFoundError('Pull request not found');
    const rows = await this.repo.reviewsForPull(prId);
    const names = new Map<string, string>();
    for (const { review } of rows) {
      if (review.agentId && !names.has(review.agentId)) {
        const a = await this.agents.getById(workspaceId, review.agentId);
        if (a) names.set(review.agentId, a.name);
      }
    }
    return rows.map(({ review, findings }) =>
      reviewToDto(review, findings, review.agentId ? names.get(review.agentId) : null),
    );
  }

  async getRunTrace(runId: string): Promise<RunTrace | undefined> {
    return this.repo.getRunTrace(runId);
  }

  // ===========================================================================
  // Multi-agent runs (SPEC-04)
  // ===========================================================================

  /**
   * The most recently started multi-agent run in the workspace, if any —
   * backs the "Multi-Agent Review" nav item landing on the last run instead
   * of always opening a fresh Configure form.
   */
  async getLatestMultiAgentRunId(workspaceId: string): Promise<string | undefined> {
    const row = await this.repo.latestMultiAgentRun(workspaceId);
    return row?.id;
  }

  /**
   * A persisted multi-agent run: its member runs (status/score/duration/cost)
   * plus the deterministic "Where agents disagree" block, built from the
   * FINISHED (done/failed) members' findings — cancelled/still-running
   * members appear as columns with no findings ("did not flag" cells, AC-32).
   */
  async getMultiAgentRun(
    workspaceId: string,
    id: string,
  ): Promise<(MultiAgentRunRecordDto & { disagreement: DisagreementGroup[] }) | undefined> {
    const data = await this.repo.getMultiAgentRun(workspaceId, id);
    if (!data) return undefined;
    const { parent, members } = data;
    const dto = toMultiAgentRunRecordDto(parent, members);

    const disagreementAgents: DisagreementAgent[] = members.map((m) => ({
      agent_id: m.agentId ?? m.runId,
      agent_name: m.agentName ?? 'Unknown agent',
    }));
    const findingsRows = await this.repo.findingsForMultiAgentRun(workspaceId, id);
    const groupable: GroupableFinding[] = findingsRows.map(({ agentId, finding }) => ({
      id: finding.id,
      agent_id: agentId,
      file: finding.file,
      start_line: finding.startLine,
      end_line: finding.endLine,
      category: finding.category as FindingCategory,
      severity: finding.severity as Severity,
      confidence: finding.confidence,
    }));
    const disagreement = buildDisagreementGroups(disagreementAgents, groupable);

    return { ...dto, disagreement };
  }

  /**
   * Pre-run per-agent time/cost estimates (US-2), each from the agent's own
   * bounded (last-5, done-only) history across the workspace — zero LLM calls.
   */
  async estimatesForAgents(workspaceId: string, agentIds: string[]): Promise<PerAgentEstimate[]> {
    return Promise.all(
      agentIds.map(async (agentId) => {
        const samples: RunHistorySample[] = await this.repo.lastDoneRunsForAgent(workspaceId, agentId);
        return buildPerAgentEstimate(agentId, samples);
      }),
    );
  }

  /**
   * Cancel every still-`running` member of a multi-agent run, leaving
   * already-finished members untouched (AC-31). Mirrors `cancelRun` per
   * member id — same signal + DB-mark + bus-complete sequence.
   */
  async cancelAllForMultiAgentRun(workspaceId: string, id: string): Promise<void> {
    const data = await this.repo.getMultiAgentRun(workspaceId, id);
    if (!data) throw new NotFoundError('Multi-agent run not found');
    const running = data.members.filter((m) => m.status === 'running');
    for (const member of running) {
      await this.cancelRun(member.runId);
    }
  }
}
