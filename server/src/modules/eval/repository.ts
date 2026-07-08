import { and, asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';

/**
 * eval module data-access — the ONLY layer touching the DB for this module.
 * Owns `eval_cases`, `eval_runs`, `eval_run_batches`, and its OWN
 * finding→review→PR resolver (mirrors `reviews/repository/review.repo.ts`'s
 * `findingContext` WITHOUT importing the `reviews` module — the eval module
 * must stay self-contained per onion-architecture's no-cross-module-coupling
 * rule; this is the confirmed R1 recommendation in the implementation plan).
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
  ownerId: string;
  name: string;
  inputDiff: string;
  inputFiles?: unknown;
  inputMeta: unknown;
  expectedOutput: unknown;
  notes?: string | null;
}

export interface InsertEvalBatch {
  agentId: string;
  agentVersion: number;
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
  batchId: string;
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
   *  matches, for this agent. jsonb `->>'finding_id'` equality — no GIN index
   *  needed at this table's expected scale (a handful of cases per agent). */
  async caseExistsForFinding(agentId: string, findingId: string): Promise<EvalCaseRow | undefined> {
    const [row] = await this.db
      .select()
      .from(t.evalCases)
      .where(
        and(
          eq(t.evalCases.ownerKind, 'agent'),
          eq(t.evalCases.ownerId, agentId),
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
        ownerKind: 'agent',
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

  /** Every case owned by this agent (AC-5). */
  async listCases(agentId: string): Promise<EvalCaseRow[]> {
    return this.db
      .select()
      .from(t.evalCases)
      .where(and(eq(t.evalCases.ownerKind, 'agent'), eq(t.evalCases.ownerId, agentId)));
  }

  /** Delete a case owned by this agent. Workspace-scoped in the query (not the
   *  caller) per `server/INSIGHTS.md`'s workspace-scoping rule. `eval_runs.case_id`
   *  has `ON DELETE cascade`, so the case's run history is removed with it.
   *  Returns `false` if no matching row existed (wrong id, wrong agent, or
   *  wrong workspace) — the route turns that into a 404. */
  async deleteCase(workspaceId: string, agentId: string, caseId: string): Promise<boolean> {
    const deleted = await this.db
      .delete(t.evalCases)
      .where(
        and(
          eq(t.evalCases.id, caseId),
          eq(t.evalCases.workspaceId, workspaceId),
          eq(t.evalCases.ownerKind, 'agent'),
          eq(t.evalCases.ownerId, agentId),
        ),
      )
      .returning({ id: t.evalCases.id });
    return deleted.length > 0;
  }

  // ---- eval_run_batches + eval_runs (a whole-set "Run") ---------------------

  async insertBatch(values: InsertEvalBatch): Promise<EvalRunBatchRow> {
    const [row] = await this.db.insert(t.evalRunBatches).values(values).returning();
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

  /** Run history for an agent's set, chronological (AC-19). */
  async listBatches(agentId: string): Promise<EvalRunBatchRow[]> {
    return this.db
      .select()
      .from(t.evalRunBatches)
      .where(eq(t.evalRunBatches.agentId, agentId))
      .orderBy(asc(t.evalRunBatches.ranAt));
  }

  /** A single batch, scoped to the agent (workspace-scoping happens one level
   *  up via the agent lookup — mirrors the rest of this module). */
  async getBatchForAgent(agentId: string, batchId: string): Promise<EvalRunBatchRow | undefined> {
    const [row] = await this.db
      .select()
      .from(t.evalRunBatches)
      .where(and(eq(t.evalRunBatches.agentId, agentId), eq(t.evalRunBatches.id, batchId)));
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

  /** Every per-case run row across every batch of this agent's set, oldest
   *  first (AC-19) — the flat `EvalRunRecord[]` history. */
  async runRecordsForAgent(agentId: string): Promise<{ run: EvalRunRow; caseName: string | null }[]> {
    const rows = await this.db
      .select({ run: t.evalRuns, caseName: t.evalCases.name })
      .from(t.evalRuns)
      .innerJoin(t.evalRunBatches, eq(t.evalRuns.batchId, t.evalRunBatches.id))
      .leftJoin(t.evalCases, eq(t.evalRuns.caseId, t.evalCases.id))
      .where(eq(t.evalRunBatches.agentId, agentId))
      .orderBy(asc(t.evalRuns.ranAt));
    return rows.map((r) => ({ run: r.run, caseName: r.caseName ?? null }));
  }
}
