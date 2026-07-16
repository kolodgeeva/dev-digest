import { and, desc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import * as t from '../../../db/schema.js';
import type { FindingRow } from '../../../db/rows.js';

/**
 * Multi-agent run data access (SPEC-04). Owns `multi_agent_runs` reads/writes
 * and the queries needed to group its member `agent_runs` + their findings.
 * Workspace scoping is enforced via the `multi_agent_runs.workspace_id` column
 * (parent) or via the parent PR (members).
 */

export type MultiAgentRunRow = typeof t.multiAgentRuns.$inferSelect;

/** One member run row, joined with its agent's (possibly since-changed) name. */
export interface MultiAgentMemberRow {
  runId: string;
  agentId: string | null;
  agentName: string | null;
  status: string | null;
  score: number | null;
  durationMs: number | null;
  costUsd: number | null;
}

/**
 * The most recently started `multi_agent_runs` parent in the workspace
 * (`ran_at` desc), regardless of PR — backs the "Multi-Agent Review" nav
 * item landing on the last run instead of always opening a fresh Configure
 * form. `undefined` when the workspace has never run a multi-agent review.
 */
export async function latestMultiAgentRun(
  db: Db,
  workspaceId: string,
): Promise<{ id: string } | undefined> {
  const [row] = await db
    .select({ id: t.multiAgentRuns.id })
    .from(t.multiAgentRuns)
    .where(eq(t.multiAgentRuns.workspaceId, workspaceId))
    .orderBy(desc(t.multiAgentRuns.ranAt))
    .limit(1);
  return row;
}

/** Create a `multi_agent_runs` parent row. Returns its id. */
export async function createMultiAgentRun(
  db: Db,
  values: { workspaceId: string; prId: string },
): Promise<string> {
  const [row] = await db
    .insert(t.multiAgentRuns)
    .values({ workspaceId: values.workspaceId, prId: values.prId })
    .returning({ id: t.multiAgentRuns.id });
  return row!.id;
}

/** Link an already-created `agent_runs` row to its `multi_agent_runs` parent. */
export async function linkAgentRunToMulti(
  db: Db,
  runId: string,
  multiAgentRunId: string,
): Promise<void> {
  await db.update(t.agentRuns).set({ multiAgentRunId }).where(eq(t.agentRuns.id, runId));
}

/** The parent row + its member agent_runs (workspace-scoped). */
export async function getMultiAgentRun(
  db: Db,
  workspaceId: string,
  id: string,
): Promise<{ parent: MultiAgentRunRow; members: MultiAgentMemberRow[] } | undefined> {
  const [parent] = await db
    .select()
    .from(t.multiAgentRuns)
    .where(and(eq(t.multiAgentRuns.workspaceId, workspaceId), eq(t.multiAgentRuns.id, id)));
  if (!parent) return undefined;

  const rows = await db
    .select({ run: t.agentRuns, agentName: t.agents.name })
    .from(t.agentRuns)
    .leftJoin(t.agents, eq(t.agents.id, t.agentRuns.agentId))
    .where(eq(t.agentRuns.multiAgentRunId, id))
    .orderBy(desc(t.agentRuns.ranAt));

  const members: MultiAgentMemberRow[] = rows.map(({ run, agentName }) => ({
    runId: run.id,
    agentId: run.agentId,
    agentName: agentName ?? null,
    status: run.status,
    score: run.score,
    durationMs: run.durationMs,
    costUsd: run.costUsd,
  }));

  return { parent, members };
}

/**
 * Findings produced by the FINISHED (done/failed) member runs of a
 * multi-agent run, tagged with the producing agent. Cancelled/running
 * members contribute no findings (they either never ran or were stopped
 * mid-flight). `reviews.run_id` has no FK (plain column match, same pattern
 * as `review.repo.ts#reviewForRun`).
 */
export async function findingsForMultiAgentRun(
  db: Db,
  workspaceId: string,
  multiAgentRunId: string,
): Promise<{ agentId: string; runId: string; finding: FindingRow }[]> {
  const finishedRuns = await db
    .select({ id: t.agentRuns.id, agentId: t.agentRuns.agentId })
    .from(t.agentRuns)
    .where(
      and(
        eq(t.agentRuns.workspaceId, workspaceId),
        eq(t.agentRuns.multiAgentRunId, multiAgentRunId),
        inArray(t.agentRuns.status, ['done', 'failed']),
      ),
    );
  const agentIdByRun = new Map(finishedRuns.map((r) => [r.id, r.agentId]));
  const runIds = finishedRuns.map((r) => r.id);
  if (runIds.length === 0) return [];

  const reviews = await db.select().from(t.reviews).where(inArray(t.reviews.runId, runIds));
  if (reviews.length === 0) return [];
  const reviewIds = reviews.map((r) => r.id);
  const findingRows = await db
    .select()
    .from(t.findings)
    .where(inArray(t.findings.reviewId, reviewIds));

  const reviewById = new Map(reviews.map((r) => [r.id, r]));
  const out: { agentId: string; runId: string; finding: FindingRow }[] = [];
  for (const finding of findingRows) {
    const review = reviewById.get(finding.reviewId);
    if (!review || !review.runId) continue;
    const agentId = agentIdByRun.get(review.runId);
    if (!agentId) continue; // agent deleted/orphaned — exclude from attribution
    out.push({ agentId, runId: review.runId, finding });
  }
  return out;
}

/** Sample used to compute a pre-run time/cost estimate for one agent. */
export interface RunHistorySample {
  durationMs: number | null;
  costUsd: number | null;
}

/**
 * The agent's last N completed (`status='done'`) runs, across the whole
 * workspace, newest first — bounded (no unbounded scan). Keyed on the LIVE
 * agent id only: `agent_runs.agent_id` is `set null` on agent delete, so an
 * orphaned row (agentId already null) can never be looked up here (EC-11).
 */
export async function lastDoneRunsForAgent(
  db: Db,
  workspaceId: string,
  agentId: string,
  limit = 5,
): Promise<RunHistorySample[]> {
  const rows = await db
    .select({ durationMs: t.agentRuns.durationMs, costUsd: t.agentRuns.costUsd })
    .from(t.agentRuns)
    .where(
      and(
        eq(t.agentRuns.workspaceId, workspaceId),
        eq(t.agentRuns.agentId, agentId),
        eq(t.agentRuns.status, 'done'),
      ),
    )
    .orderBy(desc(t.agentRuns.ranAt))
    .limit(limit);
  return rows;
}
