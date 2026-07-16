/**
 * Human-friendly seconds-formatted duration (e.g. "8.2s"), shared across the
 * run trace drawer and the multi-agent picker/Configure/results pages
 * (SPEC-04). Renders "—" for null/undefined (no history / not yet run) — same
 * "never fabricate a number" convention as `formatCost`.
 */
export function formatDuration(ms: number | null | undefined): string {
  if (ms == null) return "—";
  return `${(ms / 1000).toFixed(1)}s`;
}
