/* Pure helpers for the Evals tab — no I/O, no hooks (colocation-first). */
import type { EvalExpectation, EvalRunRecord } from "@devdigest/shared";

/** One "Run" click, reconstructed by grouping the flat, per-case
 *  `EvalRunRecord[]` history by `batch_id` (there is no dedicated
 *  list-of-runs endpoint — SPEC-03 Contracts §4 types history as
 *  `EvalRunRecord[]`, so the Evals tab derives the run list client-side). */
export interface RunGroup {
  batchId: string;
  ranAt: string;
  total: number;
  passed: number;
  errored: number;
}

/** Group the chronological per-case history into per-run summaries, newest first. */
export function groupRunsByBatch(records: EvalRunRecord[]): RunGroup[] {
  const byBatch = new Map<string, RunGroup>();
  for (const r of records) {
    if (!r.batch_id) continue;
    const g = byBatch.get(r.batch_id) ?? { batchId: r.batch_id, ranAt: r.ran_at, total: 0, passed: 0, errored: 0 };
    g.total += 1;
    if (r.status === "pass") g.passed += 1;
    if (r.status === "errored") g.errored += 1;
    if (r.ran_at < g.ranAt) g.ranAt = r.ran_at;
    byBatch.set(r.batch_id, g);
  }
  return [...byBatch.values()].sort((a, b) => (a.ranAt < b.ranAt ? 1 : -1));
}

/** Narrow a case's `expected_output` (jsonb, `unknown`) back to its
 *  discriminated shape for display — guards against malformed/legacy rows
 *  instead of trusting the cast blindly. */
export function asExpectation(value: unknown): EvalExpectation | null {
  if (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    (value as { type: unknown }).type !== undefined &&
    "file" in value
  ) {
    return value as EvalExpectation;
  }
  return null;
}

export type MetricDirection = "up" | "down" | "flat";

/** Direction of a metric delta (b − a); higher is always better for
 *  recall/precision/citation_accuracy, so positive = up = improvement. */
export function metricDirection(delta: number): MetricDirection {
  if (Math.abs(delta) < 0.001) return "flat";
  return delta > 0 ? "up" : "down";
}

export function formatPct(value: number): string {
  return `${Math.round(value * 100)}%`;
}
