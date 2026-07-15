/**
 * Small, self-contained color rotation for agent-identifying accents (colored
 * left borders on the Configure-run agent cards and the results-page
 * columns/tabs) — decorative only, no cross-route coupling (shared within
 * this one feature's route tree: `/multi-agent-review` + `/multi-agent-review/[runId]`).
 */
const AGENT_COLORS = ["var(--accent)", "var(--ok)", "var(--warn)", "var(--crit)"];

export function agentColor(index: number): string {
  return AGENT_COLORS[index % AGENT_COLORS.length]!;
}
