/**
 * Pure helpers for the eval module (side-effect free; input → output only —
 * no DB/Fastify/adapters, per onion-architecture's `domain-stays-pure`).
 */
import { z } from 'zod';
import {
  ExpectedFinding,
  type EvalCase,
  type EvalDashboard,
  type EvalOwnerKind,
  type EvalPerTrace,
  type EvalRun,
  type EvalRunRecord,
  type EvalTrendPoint,
} from '@devdigest/shared';
import { AppError, ValidationError } from '../../platform/errors.js';
import { EMPTY_METRIC } from './constants.js';
import type { EvalCaseRow, EvalPrFileRow, EvalRunBatchRow, EvalRunRow } from './repository.js';

/**
 * Derive the case's `expected_output` array from the finding's accept/dismiss
 * decision (AC-1, AC-2): `accepted_at` set → a single-entry `ExpectedFinding[]`
 * capturing file/start_line/end_line + severity/category/title; `dismissed_at`
 * set → `[]` (expect zero findings). Throws a 400 `AppError` when NEITHER is
 * set — an expectation cannot be derived from an un-acted finding (AC-3, EC-1).
 */
export function deriveExpectation(finding: {
  file: string;
  startLine: number;
  endLine: number;
  severity?: string | null;
  category?: string | null;
  title?: string | null;
  acceptedAt: Date | null;
  dismissedAt: Date | null;
}): ExpectedFinding[] {
  if (finding.acceptedAt) {
    return [
      {
        file: finding.file,
        start_line: finding.startLine,
        end_line: finding.endLine,
        severity: (finding.severity as ExpectedFinding['severity']) ?? undefined,
        category: (finding.category as ExpectedFinding['category']) ?? undefined,
        title: finding.title ?? undefined,
      },
    ];
  }
  if (finding.dismissedAt) return [];
  throw new AppError(
    'no_decision',
    'Finding has neither been accepted nor dismissed — cannot derive an eval expectation',
    400,
  );
}

/**
 * Normalize a persisted `expected_output` (jsonb, `unknown` on the wire) to
 * the canonical `ExpectedFinding[]` shape (Contracts §1, EC-14) — a pure,
 * deterministic read-time shim so legacy single-union rows (the retired
 * `EvalExpectation`: `{type:'must_find'|'must_not_flag', file, start_line,
 * end_line}`) keep scoring without a destructive data migration:
 *   - already an array → parse each entry as `ExpectedFinding` (invalid
 *     entries are dropped defensively rather than throwing — scoring must
 *     never crash on an old/malformed row);
 *   - `{type:'must_find', file, start_line, end_line}` → single-entry array;
 *   - `{type:'must_not_flag', …}` (or anything else, incl. null/undefined) → `[]`.
 */
export function normalizeExpectedOutput(raw: unknown): ExpectedFinding[] {
  if (Array.isArray(raw)) {
    return raw.flatMap((entry) => {
      const parsed = ExpectedFinding.safeParse(entry);
      return parsed.success ? [parsed.data] : [];
    });
  }
  if (raw && typeof raw === 'object') {
    const legacy = raw as { type?: unknown; file?: unknown; start_line?: unknown; end_line?: unknown };
    if (legacy.type === 'must_find' && typeof legacy.file === 'string' && typeof legacy.start_line === 'number') {
      return [
        {
          file: legacy.file,
          start_line: legacy.start_line,
          end_line: typeof legacy.end_line === 'number' ? legacy.end_line : undefined,
        },
      ];
    }
  }
  return [];
}

/** Validate a candidate `expected_output` value is a well-formed
 *  `ExpectedFinding[]` (EC-15 — a manually-authored case's expected output
 *  must be valid JSON in the canonical shape, never persisted as garbage that
 *  would make every future run of it an errored trace by construction).
 *  Throws a 422 `ValidationError` on failure; returns the parsed array. */
export function validateExpectedOutput(raw: unknown): ExpectedFinding[] {
  const parsed = z.array(ExpectedFinding).safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError('expected_output must be an array of ExpectedFinding entries', parsed.error.issues);
  }
  return parsed.data;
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
    // Despite the column's name (`agent_version`, kept for migration-diff
    // minimality — see db/schema/eval.ts), it holds the OWNER's version
    // snapshot (agent.version OR skill.version) since the 2026-07-11 owner
    // generalization (A2/A4).
    agent_version_id: batch.agentVersion == null ? null : String(batch.agentVersion),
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

/** One dashboard trend point from a persisted batch row (AC-36..38). */
export function toTrendPoint(batch: EvalRunBatchRow): EvalTrendPoint {
  return {
    ran_at: batch.ranAt.toISOString(),
    recall: batch.recall,
    precision: batch.precision,
    citation_accuracy: batch.citationAccuracy,
    pass_rate: batch.tracesTotal === 0 ? EMPTY_METRIC : batch.tracesPassed / batch.tracesTotal,
    cost_usd: batch.costUsd,
  };
}

/**
 * Build the per-owner `EvalDashboard` aggregate from persisted rows only —
 * zero LLM (AC-36/37/38). `batches` MUST be chronological ascending (oldest
 * first) so "current" = the latest batch and "delta" = latest − prior. A
 * owner that never ran (EC-17) reports the AC-16 empty-metric convention and
 * a null cost, not an error/NaN.
 */
export function buildDashboard(
  ownerKind: EvalOwnerKind,
  ownerId: string,
  casesTotal: number,
  batches: EvalRunBatchRow[],
  recentRuns: EvalRunRecord[],
): EvalDashboard {
  const latest = batches.at(-1);
  const prior = batches.at(-2);

  const current = latest
    ? {
        recall: latest.recall,
        precision: latest.precision,
        citation_accuracy: latest.citationAccuracy,
        traces_passed: latest.tracesPassed,
        traces_total: latest.tracesTotal,
        cost_usd: latest.costUsd,
      }
    : {
        recall: EMPTY_METRIC,
        precision: EMPTY_METRIC,
        citation_accuracy: EMPTY_METRIC,
        traces_passed: 0,
        traces_total: 0,
        cost_usd: null,
      };

  const delta =
    latest && prior
      ? {
          recall: latest.recall - prior.recall,
          precision: latest.precision - prior.precision,
          citation_accuracy: latest.citationAccuracy - prior.citationAccuracy,
        }
      : { recall: 0, precision: 0, citation_accuracy: 0 };

  // A simple, honest regression signal (US-7): the latest run's precision
  // dropped vs the immediately prior one. No other alert heuristic is
  // spec'd; kept intentionally minimal.
  const alert = latest && prior && latest.precision < prior.precision ? 'Precision dropped vs the previous run' : null;

  return {
    owner_kind: ownerKind,
    owner_id: ownerId,
    cases_total: casesTotal,
    current,
    delta,
    trend: batches.map(toTrendPoint),
    recent_runs: recentRuns,
    alert,
  };
}
