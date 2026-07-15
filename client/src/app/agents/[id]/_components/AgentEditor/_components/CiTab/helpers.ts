/** Pure helpers for the CI tab — no I/O, no hooks. */

/** Coarse "3 days ago" style relative time for an ISO timestamp. */
export function formatRelativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return iso;
  const diffMs = Date.now() - then;
  const abs = Math.abs(diffMs);
  const MIN = 60_000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  const suffix = diffMs >= 0 ? "ago" : "from now";
  if (abs < MIN) return "just now";
  if (abs < HOUR) return `${Math.round(abs / MIN)}m ${suffix}`;
  if (abs < DAY) return `${Math.round(abs / HOUR)}h ${suffix}`;
  return `${Math.round(abs / DAY)}d ${suffix}`;
}
