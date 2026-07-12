/* Pure helpers for the agent eval detail page (SPEC-03 AC-37) — no I/O. */
import type { EvalRunRecord, EvalTrendPoint } from "@devdigest/shared";

export interface DetailRunRow {
  batchId: string;
  ranAt: string;
  total: number;
  passed: number;
  errored: number;
  recall: number | null;
  precision: number | null;
  citation: number | null;
  cost: number | null;
}

/** `EvalDashboard.recent_runs` is a flat, per-CASE `EvalRunRecord[]` (there is
 *  no per-batch list endpoint) — group by `batch_id` into one row per "Run"
 *  click, then attach that batch's aggregate metrics from `trend[]` (matched
 *  by `ran_at`, since both are derived from the same `eval_run_batches` row
 *  server-side). Newest first. */
export function buildRunRows(records: EvalRunRecord[], trend: EvalTrendPoint[]): DetailRunRow[] {
  const groups = new Map<string, Omit<DetailRunRow, "recall" | "precision" | "citation" | "cost">>();
  for (const r of records) {
    if (!r.batch_id) continue;
    const g = groups.get(r.batch_id) ?? { batchId: r.batch_id, ranAt: r.ran_at, total: 0, passed: 0, errored: 0 };
    g.total += 1;
    if (r.status === "pass") g.passed += 1;
    if (r.status === "errored") g.errored += 1;
    if (r.ran_at < g.ranAt) g.ranAt = r.ran_at;
    groups.set(r.batch_id, g);
  }
  const byRanAt = new Map(trend.map((p) => [p.ran_at, p]));
  return [...groups.values()]
    .map((g) => {
      const point = byRanAt.get(g.ranAt);
      return {
        ...g,
        recall: point?.recall ?? null,
        precision: point?.precision ?? null,
        citation: point?.citation_accuracy ?? null,
        cost: point?.cost_usd ?? null,
      };
    })
    .sort((a, b) => (a.ranAt < b.ranAt ? 1 : -1));
}
