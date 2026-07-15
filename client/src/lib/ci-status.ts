/**
 * `CiRunStatus` → color token. Shared by the agent CI tab and the workspace
 * `/ci-runs` page (promoted here on its 2nd consumer, frontend-architecture:
 * colocate first, promote on reuse).
 */
export function statusColor(status: string | null | undefined): string {
  switch (status) {
    case "succeeded":
      return "var(--ok)";
    case "failed":
      return "var(--crit)";
    case "no_findings":
      return "var(--text-muted)";
    case "running":
      return "var(--warn)";
    default:
      return "var(--text-muted)";
  }
}
