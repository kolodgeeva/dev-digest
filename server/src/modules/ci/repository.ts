import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { CiTarget } from '@devdigest/shared';
import type { InsertCiRunAndAgentRunInput } from './types.js';

/**
 * `ci` module data-access — the ONLY place `ci_installations`/`ci_runs`
 * Drizzle queries live (onion-architecture: infrastructure). The dual-write
 * of `agent_runs`(source='ci') on ingest lives here too, in the SAME
 * transaction as the `ci_runs` insert (root INSIGHTS 2026-07-12 ·
 * codebase-pattern — the two run tables coexist by design, no FK yet).
 *
 * PR resolution (`findLocalPrId`) queries `repos`/`pull_requests` directly,
 * WITHOUT importing `modules/repos`/`modules/pulls` — mirrors
 * `modules/eval/repository.ts`'s self-contained finding→review→PR resolver,
 * which keeps this module decoupled per `no-cross-module-coupling`.
 */

export type CiInstallationRow = typeof t.ciInstallations.$inferSelect;
export type CiRunRow = typeof t.ciRuns.$inferSelect;
export type CiAgentRunRow = typeof t.agentRuns.$inferSelect;

/** A `ci_runs` row joined with its owning agent's name (CI Runs page / CI tab
 *  list — AC-28/29/30). A local join shape, not a cross-module row import. */
export interface CiRunJoinRow {
  id: string;
  ciInstallationId: string | null;
  prNumber: number | null;
  ranAt: Date | null;
  status: string | null;
  findingsCount: number | null;
  costUsd: number | null;
  githubUrl: string | null;
  source: string | null;
  durationMs: number | null;
  agentName: string | null;
  /** "owner/name" of the installation's target repo (AC-28). */
  repo: string | null;
}

export interface InsertCiInstallation {
  agentId: string;
  repo: string;
  targetType: CiTarget;
}

export class CiRepository {
  constructor(private db: Db) {}

  // ---- ci_installations --------------------------------------------------

  async insertInstallation(values: InsertCiInstallation): Promise<CiInstallationRow> {
    const [row] = await this.db
      .insert(t.ciInstallations)
      .values({ agentId: values.agentId, repo: values.repo, targetType: values.targetType })
      .returning();
    return row!;
  }

  async findInstallationByAgentRepo(
    agentId: string,
    repo: string,
  ): Promise<CiInstallationRow | undefined> {
    const [row] = await this.db
      .select()
      .from(t.ciInstallations)
      .where(and(eq(t.ciInstallations.agentId, agentId), eq(t.ciInstallations.repo, repo)));
    return row;
  }

  async listInstallationsForAgent(agentId: string): Promise<CiInstallationRow[]> {
    return this.db.select().from(t.ciInstallations).where(eq(t.ciInstallations.agentId, agentId));
  }

  /** All installations across a workspace's agents (Refresh polls every one).
   *  Workspace-scoped IN THE QUERY via the agents join (server INSIGHTS
   *  2026-07-05 — never trust the caller to have already scoped it). */
  async listInstallationsForWorkspace(workspaceId: string): Promise<CiInstallationRow[]> {
    const rows = await this.db
      .select({ installation: t.ciInstallations })
      .from(t.ciInstallations)
      .innerJoin(t.agents, eq(t.ciInstallations.agentId, t.agents.id))
      .where(eq(t.agents.workspaceId, workspaceId));
    return rows.map((r) => r.installation);
  }

  // ---- ci_runs / agent_runs dual-write (AC-25a/26/27) --------------------

  async findCiRunByGithubRunId(githubRunId: string): Promise<CiRunRow | undefined> {
    const [row] = await this.db
      .select()
      .from(t.ciRuns)
      .where(eq(t.ciRuns.githubRunId, githubRunId));
    return row;
  }

  /**
   * Dual-write agent_runs(source='ci') + ci_runs in ONE transaction. The
   * caller MUST have already checked `findCiRunByGithubRunId` for
   * idempotency (AC-25a) — this method always inserts.
   */
  async insertCiRunAndAgentRun(
    input: InsertCiRunAndAgentRunInput,
  ): Promise<{ ciRun: CiRunRow; agentRun: CiAgentRunRow }> {
    return this.db.transaction(async (tx) => {
      const [agentRun] = await tx
        .insert(t.agentRuns)
        .values({
          workspaceId: input.workspaceId,
          agentId: input.agentId,
          prId: input.prId,
          ranAt: input.ranAt,
          durationMs: input.durationMs,
          costUsd: input.costUsd,
          status: input.status,
          source: 'ci',
          findingsCount: input.findingsCount,
          blockers: input.blockers,
        })
        .returning();
      const [ciRun] = await tx
        .insert(t.ciRuns)
        .values({
          ciInstallationId: input.ciInstallationId,
          prNumber: input.prNumber,
          ranAt: input.ranAt,
          status: input.status,
          findingsCount: input.findingsCount,
          costUsd: input.costUsd,
          githubUrl: input.githubUrl,
          source: 'ci',
          githubRunId: input.githubRunId,
          durationMs: input.durationMs,
        })
        .returning();
      return { ciRun: ciRun!, agentRun: agentRun! };
    });
  }

  /**
   * Workspace-scoped run list (CI Runs page + CI tab), newest first.
   * `filters.agentId` narrows to one agent's history (CI tab, AC-29).
   * Workspace-scoped IN THE QUERY via the installation→agent join.
   */
  async listCiRuns(
    workspaceId: string,
    filters: { agentId?: string } = {},
  ): Promise<CiRunJoinRow[]> {
    const conditions = [eq(t.agents.workspaceId, workspaceId)];
    if (filters.agentId) conditions.push(eq(t.ciInstallations.agentId, filters.agentId));

    return this.db
      .select({
        id: t.ciRuns.id,
        ciInstallationId: t.ciRuns.ciInstallationId,
        prNumber: t.ciRuns.prNumber,
        ranAt: t.ciRuns.ranAt,
        status: t.ciRuns.status,
        findingsCount: t.ciRuns.findingsCount,
        costUsd: t.ciRuns.costUsd,
        githubUrl: t.ciRuns.githubUrl,
        source: t.ciRuns.source,
        durationMs: t.ciRuns.durationMs,
        agentName: t.agents.name,
        repo: t.ciInstallations.repo,
      })
      .from(t.ciRuns)
      .innerJoin(t.ciInstallations, eq(t.ciRuns.ciInstallationId, t.ciInstallations.id))
      .innerJoin(t.agents, eq(t.ciInstallations.agentId, t.agents.id))
      .where(and(...conditions))
      .orderBy(desc(t.ciRuns.ranAt));
  }

  // ---- Local PR resolution (own query — no cross-module import) ----------

  /** Resolve a local `pull_requests.id` for `repoFullName`+`prNumber` within
   *  this workspace, or null when the PR isn't locally known (AC-27) — the
   *  `ci_runs` row is still written by the caller either way. */
  async findLocalPrId(
    workspaceId: string,
    repoFullName: string,
    prNumber: number,
  ): Promise<string | null> {
    const [repo] = await this.db
      .select({ id: t.repos.id })
      .from(t.repos)
      .where(and(eq(t.repos.workspaceId, workspaceId), eq(t.repos.fullName, repoFullName)));
    if (!repo) return null;
    const [pr] = await this.db
      .select({ id: t.pullRequests.id })
      .from(t.pullRequests)
      .where(and(eq(t.pullRequests.repoId, repo.id), eq(t.pullRequests.number, prNumber)));
    return pr?.id ?? null;
  }
}
