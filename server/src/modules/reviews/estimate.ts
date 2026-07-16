import type { PerAgentEstimate } from '@devdigest/shared';

/**
 * Pure pre-run time/cost estimates (SPEC-04, US-2). No I/O, no LLM — the
 * caller (service.ts) supplies each agent's bounded run-history sample; this
 * file only computes means and the aggregate. Kept flat + pure per
 * `server/INSIGHTS.md` 2026-07-05 (domain files live alongside
 * helpers.ts/findings.ts, no `domain/` subfolder).
 */

/** One historical run's numbers, as read from `agent_runs` (last-5, done only). */
export interface RunHistorySample {
  durationMs: number | null;
  costUsd: number | null;
}

function mean(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/**
 * Build one agent's estimate from its bounded run-history sample (AC-11,
 * AC-12). `sample_size` is the number of historical runs considered — zero
 * means no history at all, which is what AC-13/EC-1 key "no estimate" off.
 */
export function buildPerAgentEstimate(agentId: string, samples: RunHistorySample[]): PerAgentEstimate {
  const durations = samples
    .map((s) => s.durationMs)
    .filter((v): v is number => v !== null && v !== undefined);
  const costs = samples.map((s) => s.costUsd).filter((v): v is number => v !== null && v !== undefined);
  return {
    agent_id: agentId,
    time_ms_avg: mean(durations),
    cost_usd_avg: mean(costs),
    sample_size: samples.length,
  };
}

/** Aggregate estimate across a set of selected agents' per-agent estimates. */
export interface AggregateEstimate {
  /** Max of the per-agent time estimates that have history (parallel fan-out). */
  time_ms: number | null;
  /** Sum of the per-agent cost estimates that have history. */
  cost_usd: number | null;
  /** True when ≥1 selected agent has no history (AC-29). */
  approximate: boolean;
  /** How many selected agents were excluded from the aggregate for lack of history. */
  excluded_count: number;
}

/**
 * Aggregate = max(time) / sum(cost) over agents WITH history only; agents
 * with a null estimate (sample_size === 0) contribute nothing and are counted
 * in `excluded_count` (AC-14, AC-29, EC-1).
 */
export function buildAggregateEstimate(perAgent: PerAgentEstimate[]): AggregateEstimate {
  const withHistory = perAgent.filter((e) => e.sample_size > 0);
  const times = withHistory
    .map((e) => e.time_ms_avg)
    .filter((v): v is number => v !== null && v !== undefined);
  const costs = withHistory
    .map((e) => e.cost_usd_avg)
    .filter((v): v is number => v !== null && v !== undefined);
  const excludedCount = perAgent.length - withHistory.length;
  return {
    time_ms: times.length ? Math.max(...times) : null,
    cost_usd: costs.length ? costs.reduce((a, b) => a + b, 0) : null,
    approximate: excludedCount > 0,
    excluded_count: excludedCount,
  };
}
