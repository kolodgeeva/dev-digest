import { z } from 'zod';
import { Finding, FindingCategory, Severity, Verdict } from './findings.js';
import { Intent, SmartDiff } from './brief.js';

/**
 * A2 — Review-Core API surface contracts. These extend the core
 * Review/Finding/Intent/SmartDiff contracts with the persisted/transport shapes
 * the reviewer endpoints return. A2 owns this file; the barrel re-exports it.
 *
 * Distinct from `Finding` (the raw LLM-output unit): `FindingRecord` adds the
 * persisted row identity + action timestamps so the UI can render accept/dismiss
 * state and the `review_id` it belongs to.
 */

export const FindingRecord = Finding.extend({
  review_id: z.string(),
  accepted_at: z.string().nullable(),
  dismissed_at: z.string().nullable(),
});
export type FindingRecord = z.infer<typeof FindingRecord>;

/** A persisted review with its kept findings + grounding summary. */
export const ReviewRecord = z.object({
  id: z.string(),
  pr_id: z.string(),
  agent_id: z.string().nullable(),
  run_id: z.string().nullable(),
  agent_name: z.string().nullish(),
  kind: z.enum(['summary', 'review']),
  verdict: Verdict.nullable(),
  summary: z.string().nullable(),
  score: z.number().int().nullable(),
  model: z.string().nullable(),
  grounding: z.string().nullish(),
  created_at: z.string(),
  findings: z.array(FindingRecord),
});
export type ReviewRecord = z.infer<typeof ReviewRecord>;

/**
 * Response of `POST /pulls/:id/review`. Each requested agent produces a run that
 * streams over SSE at `/runs/:runId/events`; clients subscribe per run. The
 * persisted reviews are also returned once the (synchronous) run completes.
 */
export const ReviewRunTarget = z.object({
  run_id: z.string(),
  agent_id: z.string(),
  agent_name: z.string(),
});
export type ReviewRunTarget = z.infer<typeof ReviewRunTarget>;

export const ReviewRunResponse = z.object({
  pr_id: z.string(),
  runs: z.array(ReviewRunTarget),
  reviews: z.array(ReviewRecord),
  /** The `multi_agent_runs` parent id when 2+ agents were targeted (SPEC-04);
   *  null for the existing single-agent path. */
  multi_agent_run_id: z.string().nullish(),
});
export type ReviewRunResponse = z.infer<typeof ReviewRunResponse>;

/** Intent persisted for a PR (the Intent plus the pr_id it scopes). */
export const PrIntentRecord = Intent.extend({ pr_id: z.string() });
export type PrIntentRecord = z.infer<typeof PrIntentRecord>;

/** Smart-diff response for a PR (the SmartDiff). */
export const SmartDiffResponse = SmartDiff;
export type SmartDiffResponse = z.infer<typeof SmartDiffResponse>;

// ---- Multi-agent review (SPEC-04) ----

/** Live/final run status of one member agent run within a multi-agent run. */
export const RunStatus = z.enum(['running', 'done', 'failed', 'cancelled']);
export type RunStatus = z.infer<typeof RunStatus>;

/** One member agent's run within a `MultiAgentRunRecord`. */
export const MultiAgentMember = z.object({
  run_id: z.string(),
  agent_id: z.string(),
  agent_name: z.string(),
  status: RunStatus,
  score: z.number().int().nullish(),
  duration_ms: z.number().int().nullish(),
  cost_usd: z.number().nullish(),
});
export type MultiAgentMember = z.infer<typeof MultiAgentMember>;

/** A persisted `multi_agent_runs` parent grouping its member agent runs. */
export const MultiAgentRunRecord = z.object({
  id: z.string(),
  pr_id: z.string(),
  ran_at: z.string(),
  completion_label: z.string(),
  agents: z.array(MultiAgentMember),
});
export type MultiAgentRunRecord = z.infer<typeof MultiAgentRunRecord>;

/** Pre-run time/cost estimate for one agent, derived from its run history. */
export const PerAgentEstimate = z.object({
  agent_id: z.string(),
  time_ms_avg: z.number().nullable(),
  cost_usd_avg: z.number().nullable(),
  sample_size: z.number().int(),
});
export type PerAgentEstimate = z.infer<typeof PerAgentEstimate>;

/** One agent's verdict cell within a `DisagreementGroup`. */
export const DisagreementCell = z.object({
  agent_id: z.string(),
  agent_name: z.string(),
  flagged: z.boolean(),
  severity: Severity.nullish(),
  confidence: z.number().nullish(),
  finding_count: z.number().int().nullish(),
  finding_id: z.string().nullish(),
});
export type DisagreementCell = z.infer<typeof DisagreementCell>;

/** One cross-agent grouped location ("Where agents disagree"). */
export const DisagreementGroup = z.object({
  file: z.string(),
  start_line: z.number().int(),
  end_line: z.number().int(),
  category: FindingCategory,
  is_conflict: z.boolean(),
  cells: z.array(DisagreementCell),
});
export type DisagreementGroup = z.infer<typeof DisagreementGroup>;
