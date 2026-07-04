import { and, eq } from 'drizzle-orm';
import type { Db } from '../../../db/client.js';
import * as t from '../../../db/schema.js';
import type { Intent, RiskBrief } from '@devdigest/shared';
import type { PullRow } from '../../../db/rows.js';

/** Persisted brief record — what GET /pulls/:id/brief returns. */
export interface BriefRecord {
  brief: RiskBrief;
  head_sha: string;
  computed_at: string;
  cost: { tokens_in: number; tokens_out: number; usd: number | null };
  missing_inputs: string[];
}

// ---- PR lookup (workspace-scoped) -----------------------------------------

export async function getPull(
  db: Db,
  workspaceId: string,
  prId: string,
): Promise<PullRow | undefined> {
  const [row] = await db
    .select()
    .from(t.pullRequests)
    .where(and(eq(t.pullRequests.workspaceId, workspaceId), eq(t.pullRequests.id, prId)));
  return row;
}

export async function getRepo(
  db: Db,
  repoId: string,
): Promise<typeof t.repos.$inferSelect | undefined> {
  const [row] = await db.select().from(t.repos).where(eq(t.repos.id, repoId));
  return row;
}

export async function getPrFiles(
  db: Db,
  prId: string,
): Promise<(typeof t.prFiles.$inferSelect)[]> {
  return db.select().from(t.prFiles).where(eq(t.prFiles.prId, prId));
}

/**
 * Record the commit a review just ran against, so the PR list can derive
 * `reviewed` vs `needs_review` (head moved since the last review) vs `stale`.
 */
export async function markReviewed(db: Db, prId: string, sha: string): Promise<void> {
  await db
    .update(t.pullRequests)
    .set({ lastReviewedSha: sha })
    .where(eq(t.pullRequests.id, prId));
}

// ---- intent ---------------------------------------------------------------

export async function upsertIntent(db: Db, prId: string, intent: Intent): Promise<void> {
  await db
    .insert(t.prIntent)
    .values({
      prId,
      intent: intent.intent,
      inScope: intent.in_scope,
      outOfScope: intent.out_of_scope,
    })
    .onConflictDoUpdate({
      target: t.prIntent.prId,
      set: { intent: intent.intent, inScope: intent.in_scope, outOfScope: intent.out_of_scope },
    });
}

export async function getIntent(db: Db, prId: string): Promise<Intent | undefined> {
  const [row] = await db.select().from(t.prIntent).where(eq(t.prIntent.prId, prId));
  if (!row) return undefined;
  return { intent: row.intent, in_scope: row.inScope, out_of_scope: row.outOfScope };
}

// ---- brief ----------------------------------------------------------------

/** Read the stored brief record for a PR; returns undefined when none exists. */
export async function getBrief(db: Db, prId: string): Promise<BriefRecord | undefined> {
  const [row] = await db.select().from(t.prBrief).where(eq(t.prBrief.prId, prId));
  if (!row || !row.headSha || !row.computedAt || !row.cost) return undefined;
  const brief = row.json as RiskBrief;
  return {
    brief,
    head_sha: row.headSha,
    computed_at: row.computedAt.toISOString(),
    cost: row.cost,
    missing_inputs: (row.missingInputs as string[] | null) ?? [],
  };
}

/** Upsert (insert-or-replace) the brief for a PR. */
export async function upsertBrief(
  db: Db,
  prId: string,
  brief: RiskBrief,
  headSha: string,
  cost: { tokens_in: number; tokens_out: number; usd: number | null },
  missingInputs: string[],
): Promise<void> {
  const now = new Date();
  await db
    .insert(t.prBrief)
    .values({
      prId,
      json: brief as unknown as Record<string, unknown>,
      headSha,
      cost,
      computedAt: now,
      missingInputs,
    })
    .onConflictDoUpdate({
      target: t.prBrief.prId,
      set: {
        json: brief as unknown as Record<string, unknown>,
        headSha,
        cost,
        computedAt: now,
        missingInputs,
      },
    });
}
