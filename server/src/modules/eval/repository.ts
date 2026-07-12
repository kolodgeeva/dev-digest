import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { EvalOwnerKind } from '@devdigest/shared';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';

/**
 * eval module data-access — the ONLY layer touching the DB for this module.
 * Owns `eval_cases`, `eval_runs`, `eval_run_batches`, and its OWN
 * finding→review→PR resolver (mirrors `reviews/repository/review.repo.ts`'s
 * `findingContext` WITHOUT importing the `reviews` module — the eval module
 * must stay self-contained per onion-architecture's no-cross-module-coupling
 * rule; this is the confirmed R1 recommendation in the implementation plan).
 *
 * Owner-generalized 2026-07-11 (SPEC-03 revision, AC-31/AC-32): every method
 * below is parameterized by `ownerKind` ('agent' | 'skill') + `ownerId` —
 * there is no hardcoded `'agent'` filter left in this file.
 */

export type EvalCaseRow = typeof t.evalCases.$inferSelect;
export type EvalRunRow = typeof t.evalRuns.$inferSelect;
export type EvalRunBatchRow = typeof t.evalRunBatches.$inferSelect;
/** Mirrors reviews' `FindingRow`/`PullRow` (same underlying tables) — a local
 *  type, not an import, to keep this module decoupled from `modules/reviews`. */
export type EvalFindingRow = typeof t.findings.$inferSelect;
export type EvalPullRow = typeof t.pullRequests.$inferSelect;
export type EvalPrFileRow = typeof t.prFiles.$inferSelect;

export interface InsertEvalCase {
  workspaceId: string;
  ownerKind: EvalOwnerKind;
  ownerId: string;
  name: string;
  inputDiff: string;
  inputFiles?: unknown;
  inputMeta: unknown;
  expectedOutput: unknown;
  notes?: string | null;
}

export interface UpdateEvalCase {
  name?: string;
  expectedOutput?: unknown;
  notes?: string | null;
}

export interface InsertEvalBatch {
  ownerKind: EvalOwnerKind;
  ownerId: string;
  /** Set (equal to ownerId) ONLY for ownerKind='agent'; null for a skill run —
   *  never point this FK at a skill (A2/schema comment). */
  agentId: string | null;
  /** The owner's version snapshot at run time (agent.version or skill.version). */
  ownerVersion: number | null;
  recall: number;
  precision: number;
  citationAccuracy: number;
  tracesPassed: number;
  tracesTotal: number;
  tracesErrored: number;
  costUsd: number | null;
}

export interface InsertEvalRunRow {
  caseId: string;
  /** Null for a single-case run (AC-29/30) — not part of a whole-set batch. */
  batchId: string | null;
  actualOutput: unknown;
  status: 'pass' | 'fail' | 'errored';
  pass: boolean | null;
  recall: number | null;
  precision: number | null;
  citationAccuracy: number | null;
  durationMs: number | null;
  costUsd: number | null;
}

export class EvalRepository {
  constructor(private db: Db) {}

  // ---- finding → review → PR resolution (own query; mirrors findingContext) --

  /**
   * Resolve a finding's owning PR for workspace-scoping + input freezing
   * (AC-4). Own join — does NOT import `modules/reviews`. Returns undefined if
   * the finding, its review, or the review's PR doesn't exist.
   */
  async findingForCase(
    findingId: string,
  ): Promise<{ finding: EvalFindingRow; pull: EvalPullRow } | undefined> {
    const [finding] = await this.db.select().from(t.findings).where(eq(t.findings.id, findingId));
    if (!finding) return undefined;
    const [review] = await this.db
      .select({ prId: t.reviews.prId })
      .from(t.reviews)
      .where(eq(t.reviews.id, finding.reviewId));
    if (!review) return undefined;
    const [pull] = await this.db
      .select()
      .from(t.pullRequests)
      .where(eq(t.pullRequests.id, review.prId));
    if (!pull) return undefined;
    return { finding, pull };
  }

  /** The changed-file patches for a PR (to freeze the finding's file as the
   *  case's `input_diff` fragment) — own query, mirrors `reviews/diff-loader.ts`'s
   *  `pr_files` read without importing `modules/reviews`. */
  async prFilesFor(prId: string): Promise<EvalPrFileRow[]> {
    return this.db.select().from(t.prFiles).where(eq(t.prFiles.prId, prId));
  }

  // ---- eval_cases -----------------------------------------------------------

  /** Dedupe guard (AC-4a/EC-10): an existing case whose `input_meta.finding_id`
   *  matches, for this owner. jsonb `->>'finding_id'` equality — no GIN index
   *  needed at this table's expected scale (a handful of cases per owner). */
  async caseExistsForFinding(
    ownerKind: EvalOwnerKind,
    ownerId: string,
    findingId: string,
  ): Promise<EvalCaseRow | undefined> {
    const [row] = await this.db
      .select()
      .from(t.evalCases)
      .where(
        and(
          eq(t.evalCases.ownerKind, ownerKind),
          eq(t.evalCases.ownerId, ownerId),
          sql`${t.evalCases.inputMeta} ->> 'finding_id' = ${findingId}`,
        ),
      );
    return row;
  }

  async insertCase(values: InsertEvalCase): Promise<EvalCaseRow> {
    const [row] = await this.db
      .insert(t.evalCases)
      .values({
        workspaceId: values.workspaceId,
        ownerKind: values.ownerKind,
        ownerId: values.ownerId,
        name: values.name,
        inputDiff: values.inputDiff,
        inputFiles: (values.inputFiles as object | null | undefined) ?? null,
        inputMeta: values.inputMeta as object,
        expectedOutput: values.expectedOutput as object,
        notes: values.notes ?? null,
      })
      .returning();
    return row!;
  }

  /** Every case owned by this owner (AC-5, AC-31). */
  async listCases(ownerKind: EvalOwnerKind, ownerId: string): Promise<EvalCaseRow[]> {
    return this.db
      .select()
      .from(t.evalCases)
      .where(and(eq(t.evalCases.ownerKind, ownerKind), eq(t.evalCases.ownerId, ownerId)));
  }

  /** A single case, scoped to workspace + owner (used by edit/single-run). */
  async getCase(
    workspaceId: string,
    ownerKind: EvalOwnerKind,
    ownerId: string,
    caseId: string,
  ): Promise<EvalCaseRow | undefined> {
    const [row] = await this.db
      .select()
      .from(t.evalCases)
      .where(
        and(
          eq(t.evalCases.id, caseId),
          eq(t.evalCases.workspaceId, workspaceId),
          eq(t.evalCases.ownerKind, ownerKind),
          eq(t.evalCases.ownerId, ownerId),
        ),
      );
    return row;
  }

  /**
   * Curation-only update (AC-25/26/27): name / expected_output / notes ONLY —
   * the frozen input (input_diff/input_files/input_meta) is never touched
   * here (there is no parameter for it), so the type system itself prevents
   * an edit from re-freezing a different input under the same case id.
   * Returns undefined if no matching row (wrong id/workspace/owner).
   */
  async updateCase(
    workspaceId: string,
    ownerKind: EvalOwnerKind,
    ownerId: string,
    caseId: string,
    patch: UpdateEvalCase,
  ): Promise<EvalCaseRow | undefined> {
    const set: Record<string, unknown> = {};
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.expectedOutput !== undefined) set.expectedOutput = patch.expectedOutput;
    if (patch.notes !== undefined) set.notes = patch.notes;
    if (Object.keys(set).length === 0) return this.getCase(workspaceId, ownerKind, ownerId, caseId);

    const [row] = await this.db
      .update(t.evalCases)
      .set(set)
      .where(
        and(
          eq(t.evalCases.id, caseId),
          eq(t.evalCases.workspaceId, workspaceId),
          eq(t.evalCases.ownerKind, ownerKind),
          eq(t.evalCases.ownerId, ownerId),
        ),
      )
      .returning();
    return row;
  }

  /** Delete a case owned by this owner. Workspace-scoped in the query (not the
   *  caller) per `server/INSIGHTS.md`'s workspace-scoping rule. `eval_runs.case_id`
   *  has `ON DELETE cascade`, so the case's run history is removed with it.
   *  Returns `false` if no matching row existed (wrong id, wrong owner, or
   *  wrong workspace) — the route turns that into a 404. */
  async deleteCase(
    workspaceId: string,
    ownerKind: EvalOwnerKind,
    ownerId: string,
    caseId: string,
  ): Promise<boolean> {
    const deleted = await this.db
      .delete(t.evalCases)
      .where(
        and(
          eq(t.evalCases.id, caseId),
          eq(t.evalCases.workspaceId, workspaceId),
          eq(t.evalCases.ownerKind, ownerKind),
          eq(t.evalCases.ownerId, ownerId),
        ),
      )
      .returning({ id: t.evalCases.id });
    return deleted.length > 0;
  }

  // ---- eval_run_batches + eval_runs (a whole-set "Run") ---------------------

  async insertBatch(values: InsertEvalBatch): Promise<EvalRunBatchRow> {
    const [row] = await this.db
      .insert(t.evalRunBatches)
      .values({
        ownerKind: values.ownerKind,
        ownerId: values.ownerId,
        agentId: values.agentId,
        agentVersion: values.ownerVersion,
        recall: values.recall,
        precision: values.precision,
        citationAccuracy: values.citationAccuracy,
        tracesPassed: values.tracesPassed,
        tracesTotal: values.tracesTotal,
        tracesErrored: values.tracesErrored,
        costUsd: values.costUsd,
      })
      .returning();
    return row!;
  }

  /** Bulk-insert the per-case rows for a batch (AC-17). No-op for an empty set. */
  async insertRunRows(rows: InsertEvalRunRow[]): Promise<void> {
    if (rows.length === 0) return;
    await this.db.insert(t.evalRuns).values(
      rows.map((r) => ({
        caseId: r.caseId,
        batchId: r.batchId,
        actualOutput: r.actualOutput as object | null,
        status: r.status,
        pass: r.pass,
        recall: r.recall,
        precision: r.precision,
        citationAccuracy: r.citationAccuracy,
        durationMs: r.durationMs,
        costUsd: r.costUsd,
      })),
    );
  }

  /** A single (non-batched) run row insert — single-case run (AC-29/30). */
  async insertRunRow(row: InsertEvalRunRow): Promise<EvalRunRow> {
    const [inserted] = await this.db
      .insert(t.evalRuns)
      .values({
        caseId: row.caseId,
        batchId: row.batchId,
        actualOutput: row.actualOutput as object | null,
        status: row.status,
        pass: row.pass,
        recall: row.recall,
        precision: row.precision,
        citationAccuracy: row.citationAccuracy,
        durationMs: row.durationMs,
        costUsd: row.costUsd,
      })
      .returning();
    return inserted!;
  }

  /** Run history for an owner's set, chronological ascending (AC-19, used for
   *  dashboard trend too — oldest first). */
  async listBatches(ownerKind: EvalOwnerKind, ownerId: string): Promise<EvalRunBatchRow[]> {
    return this.db
      .select()
      .from(t.evalRunBatches)
      .where(and(eq(t.evalRunBatches.ownerKind, ownerKind), eq(t.evalRunBatches.ownerId, ownerId)))
      .orderBy(asc(t.evalRunBatches.ranAt));
  }

  /** A single batch, scoped to the owner (workspace-scoping happens one level
   *  up via the owner lookup — mirrors the rest of this module). */
  async getBatch(ownerKind: EvalOwnerKind, ownerId: string, batchId: string): Promise<EvalRunBatchRow | undefined> {
    const [row] = await this.db
      .select()
      .from(t.evalRunBatches)
      .where(
        and(eq(t.evalRunBatches.ownerKind, ownerKind), eq(t.evalRunBatches.ownerId, ownerId), eq(t.evalRunBatches.id, batchId)),
      );
    return row;
  }

  /** A batch's per-case rows, each carrying its case's name + frozen expectation
   *  (to reconstruct `EvalRun.per_trace` for a HISTORICAL batch — the fresh
   *  in-memory `score()` result covers a just-completed run; reads reconstruct
   *  it from these joined rows instead). */
  async runRecordsForBatch(
    batchId: string,
  ): Promise<{ run: EvalRunRow; caseName: string | null; caseExpectedOutput: unknown }[]> {
    const rows = await this.db
      .select({
        run: t.evalRuns,
        caseName: t.evalCases.name,
        caseExpectedOutput: t.evalCases.expectedOutput,
      })
      .from(t.evalRuns)
      .leftJoin(t.evalCases, eq(t.evalRuns.caseId, t.evalCases.id))
      .where(eq(t.evalRuns.batchId, batchId));
    return rows.map((r) => ({ run: r.run, caseName: r.caseName ?? null, caseExpectedOutput: r.caseExpectedOutput }));
  }

  /** Every per-case run row for this owner's set, oldest first (AC-19) — the
   *  flat `EvalRunRecord[]` history. Joined through `eval_cases` (NOT
   *  `eval_run_batches`) so a SINGLE-case run (AC-29/30, `batch_id = null`)
   *  shows up in history too, not just whole-set batch runs. */
  async runRecordsForOwner(ownerKind: EvalOwnerKind, ownerId: string): Promise<{ run: EvalRunRow; caseName: string | null }[]> {
    const rows = await this.db
      .select({ run: t.evalRuns, caseName: t.evalCases.name })
      .from(t.evalRuns)
      .innerJoin(t.evalCases, eq(t.evalRuns.caseId, t.evalCases.id))
      .where(and(eq(t.evalCases.ownerKind, ownerKind), eq(t.evalCases.ownerId, ownerId)))
      .orderBy(asc(t.evalRuns.ranAt));
    return rows.map((r) => ({ run: r.run, caseName: r.caseName ?? null }));
  }

  /** Most recent per-case run rows across MULTIPLE owners of the same kind
   *  (cross-agent dashboard's "Recent eval runs · all agents", AC-36/38) —
   *  newest first, capped at `limit`. Each row carries its own owner id so the
   *  caller can link it to that owner's detail page. Joined through
   *  `eval_cases` for the same single-case-run reason as `runRecordsForOwner`. */
  async recentRunRecordsForOwners(
    ownerKind: EvalOwnerKind,
    ownerIds: string[],
    limit: number,
  ): Promise<{ run: EvalRunRow; caseName: string | null; ownerId: string }[]> {
    if (ownerIds.length === 0) return [];
    const rows = await this.db
      .select({ run: t.evalRuns, caseName: t.evalCases.name, ownerId: t.evalCases.ownerId })
      .from(t.evalRuns)
      .innerJoin(t.evalCases, eq(t.evalRuns.caseId, t.evalCases.id))
      .where(and(eq(t.evalCases.ownerKind, ownerKind), inArray(t.evalCases.ownerId, ownerIds)))
      .orderBy(desc(t.evalRuns.ranAt))
      .limit(limit);
    return rows.map((r) => ({ run: r.run, caseName: r.caseName ?? null, ownerId: r.ownerId }));
  }
}
