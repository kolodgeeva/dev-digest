/* Pure helpers shared by the /eval dashboard + /eval/[agentId] detail pages
   (SPEC-03 AC-36..38) — no I/O, no hooks. */

export function formatPct(value: number | null | undefined): string {
  return value == null ? "—" : `${Math.round(value * 100)}%`;
}

export type MetricDirection = "up" | "down" | "flat";

/** Direction of a metric delta (b − a); higher is always better for
 *  recall/precision/citation_accuracy, so positive = up = improvement. */
export function metricDirection(delta: number): MetricDirection {
  if (Math.abs(delta) < 0.001) return "flat";
  return delta > 0 ? "up" : "down";
}
