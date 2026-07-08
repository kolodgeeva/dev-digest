/**
 * Pure helpers for the eval module (side-effect free; input → output only —
 * no DB/Fastify/adapters, per onion-architecture's `domain-stays-pure`).
 */
import type { EvalCase, EvalExpectation, EvalPerTrace, EvalRun, EvalRunRecord } from '@devdigest/shared';
import { AppError } from '../../platform/errors.js';
import type { EvalCaseRow, EvalPrFileRow, EvalRunBatchRow, EvalRunRow } from './repository.js';

/**
 * Derive the case's expectation from the finding's accept/dismiss decision
 * (AC-1, AC-2): `accepted_at` set → `must_find`; `dismissed_at` set →
 * `must_not_flag`. Throws a 400 `AppError` when NEITHER is set — an
 * expectation type cannot be derived from an un-acted finding (AC-3, EC-1).
 */
export function deriveExpectation(finding: {
  file: string;
  startLine: number;
  endLine: number;
  acceptedAt: Date | null;
  dismissedAt: Date | null;
}): EvalExpectation {
  if (finding.acceptedAt) {
    return { type: 'must_find', file: finding.file, start_line: finding.startLine, end_line: finding.endLine };
  }
  if (finding.dismissedAt) {
    return {
      type: 'must_not_flag',
      file: finding.file,
      start_line: finding.startLine,
      end_line: finding.endLine,
    };
  }
  throw new AppError(
    'no_decision',
    'Finding has neither been accepted nor dismissed — cannot derive an eval expectation',
    400,
  );
}

/**
 * Freeze the finding's file patch as a self-contained unified-diff fragment
 * (`input_diff`) — the same synthetic-diff text shape
 * `reviews/diff-loader.ts`'s `diffFromPrFiles` builds from `pr_files`, so it
 * round-trips through `parseUnifiedDiff` unchanged at run time (AC-7).
 * Returns `undefined` when the file has no patch (nothing to freeze).
 */
export function buildInputDiff(file: Pick<EvalPrFileRow, 'path' | 'patch'>): string | undefined {
  if (!file.patch) return undefined;
  return [`diff --git a/${file.path} b/${file.path}`, `--- a/${file.path}`, `+++ b/${file.path}`, file.patch].join(
    '\n',
  );
}

export function toEvalCaseDto(row: EvalCaseRow): EvalCase {
  return {
    id: row.id,
    owner_kind: row.ownerKind,
    owner_id: row.ownerId,
    name: row.name,
    input_diff: row.inputDiff ?? '',
    input_files: row.inputFiles,
    input_meta: row.inputMeta,
    expected_output: row.expectedOutput,
    notes: row.notes,
  };
}

export function toEvalRunRecordDto(run: EvalRunRow, caseName: string | null): EvalRunRecord {
  return {
    id: run.id,
    case_id: run.caseId,
    case_name: caseName,
    batch_id: run.batchId,
    ran_at: run.ranAt.toISOString(),
    actual_output: run.actualOutput,
    status: run.status,
    recall: run.recall,
    precision: run.precision,
    citation_accuracy: run.citationAccuracy,
    duration_ms: run.durationMs,
    cost_usd: run.costUsd,
  };
}

/** The batch aggregate (`EvalRun`) for a completed "Run" (AC-17). */
export function toEvalRunDto(
  batch: EvalRunBatchRow,
  perTrace: EvalRun['per_trace'],
  durationMs: number,
): EvalRun {
  return {
    recall: batch.recall,
    precision: batch.precision,
    citation_accuracy: batch.citationAccuracy,
    traces_passed: batch.tracesPassed,
    traces_total: batch.tracesTotal,
    duration_ms: durationMs,
    cost_usd: batch.costUsd,
    per_trace: perTrace,
    traces_errored: batch.tracesErrored,
    agent_version_id: String(batch.agentVersion),
  };
}

/**
 * Reconstruct `EvalRun.per_trace` for a HISTORICAL batch from its joined
 * `eval_runs` rows (a freshly-completed run instead uses the in-memory
 * `score()` result directly — no DB round-trip needed for that case).
 */
export function toPerTrace(
  rows: { run: EvalRunRow; caseName: string | null; caseExpectedOutput: unknown }[],
): EvalPerTrace[] {
  return rows.map((r) => ({
    name: r.caseName ?? r.run.caseId,
    pass: r.run.status === 'pass',
    expected: r.caseExpectedOutput,
    actual: r.run.actualOutput,
  }));
}

/** Per-metric delta (b − a) for a two-run comparison (AC-20). */
export function toCompareDelta(a: EvalRun, b: EvalRun): { recall: number; precision: number; citation_accuracy: number } {
  return {
    recall: b.recall - a.recall,
    precision: b.precision - a.precision,
    citation_accuracy: b.citation_accuracy - a.citation_accuracy,
  };
}
