import { z } from 'zod';

/**
 * PR Brief building blocks: Intent, Blast radius, Risks, PR History,
 * Smart Diff. Composed into PrBrief.
 */

// ---- Intent ----
export const Intent = z.object({
  intent: z.string(),
  in_scope: z.array(z.string()),
  out_of_scope: z.array(z.string()),
});
export type Intent = z.infer<typeof Intent>;

// ---- Blast radius ----
export const ChangedSymbol = z.object({
  name: z.string(),
  file: z.string(),
  kind: z.string(),
});
export type ChangedSymbol = z.infer<typeof ChangedSymbol>;

export const BlastCaller = z.object({
  name: z.string(),
  file: z.string(),
  line: z.number().int(),
});
export type BlastCaller = z.infer<typeof BlastCaller>;

export const DownstreamImpact = z.object({
  symbol: z.string(),
  callers: z.array(BlastCaller),
  endpoints_affected: z.array(z.string()),
  crons_affected: z.array(z.string()),
});
export type DownstreamImpact = z.infer<typeof DownstreamImpact>;

export const BlastRadius = z.object({
  changed_symbols: z.array(ChangedSymbol),
  downstream: z.array(DownstreamImpact),
  summary: z.string(),
});
export type BlastRadius = z.infer<typeof BlastRadius>;

// ---- Risks ----
export const RiskSeverity = z.enum(['high', 'medium', 'low']);
export type RiskSeverity = z.infer<typeof RiskSeverity>;

export const Risk = z.object({
  kind: z.string(),
  title: z.string(),
  explanation: z.string(),
  severity: RiskSeverity,
  file_refs: z.array(z.string()),
});
export type Risk = z.infer<typeof Risk>;

export const Risks = z.object({
  risks: z.array(Risk),
});
export type Risks = z.infer<typeof Risks>;

// ---- PR History ----
export const PrHistoryItem = z.object({
  pr_number: z.number().int(),
  title: z.string(),
  merged_at: z.string(),
  author: z.string(),
  files_overlap: z.array(z.string()),
  notes: z.string(),
});
export type PrHistoryItem = z.infer<typeof PrHistoryItem>;

export const PrHistory = z.object({
  history: z.array(PrHistoryItem),
});
export type PrHistory = z.infer<typeof PrHistory>;

// ---- Smart Diff ----
export const SmartDiffRole = z.enum(['core', 'wiring', 'boilerplate']);
export type SmartDiffRole = z.infer<typeof SmartDiffRole>;

export const SmartDiffFile = z.object({
  path: z.string(),
  pseudocode_summary: z.string().nullish(),
  additions: z.number().int(),
  deletions: z.number().int(),
  finding_lines: z.array(z.number().int()),
});
export type SmartDiffFile = z.infer<typeof SmartDiffFile>;

export const SmartDiffGroup = z.object({
  role: SmartDiffRole,
  files: z.array(SmartDiffFile),
});
export type SmartDiffGroup = z.infer<typeof SmartDiffGroup>;

export const ProposedSplit = z.object({
  name: z.string(),
  files: z.array(z.string()),
});
export type ProposedSplit = z.infer<typeof ProposedSplit>;

export const SmartDiff = z.object({
  groups: z.array(SmartDiffGroup),
  split_suggestion: z.object({
    too_big: z.boolean(),
    total_lines: z.number().int(),
    proposed_splits: z.array(ProposedSplit),
  }),
});
export type SmartDiff = z.infer<typeof SmartDiff>;

// ---- Composed PR Brief (pr_brief.json) ----
export const PrBrief = z.object({
  intent: Intent,
  blast: BlastRadius,
  risks: Risks,
  history: PrHistory,
});
export type PrBrief = z.infer<typeof PrBrief>;

// ---- Why+Risk Brief (SPEC-02) ----
// Distinct from the composed PrBrief above: the single-LLM-call brief rendered
// by PrBriefCard. Named RiskBrief (after the `risk_brief` feature model) to
// avoid colliding with PrBrief.

export const RiskLevel = z.enum(['approve', 'comment', 'request_changes']);
export type RiskLevel = z.infer<typeof RiskLevel>;

// A grounded, clickable reference: a file ref (line optional) or an endpoint
// ref (endpoint set, line null). `file` is always the repo-relative anchor.
export const BriefRef = z.object({
  file: z.string(),
  line: z.number().int().nullable(),
  endpoint: z.string().nullable(),
});
export type BriefRef = z.infer<typeof BriefRef>;

export const BriefFocusItem = z.object({
  ref: BriefRef,
  why: z.string(),
});
export type BriefFocusItem = z.infer<typeof BriefFocusItem>;

export const BriefRisk = z.object({
  title: z.string(),
  explanation: z.string(),
  severity: RiskSeverity,
  ref: BriefRef,
});
export type BriefRisk = z.infer<typeof BriefRisk>;

export const RiskBrief = z.object({
  what: z.string(),
  why: z.string(),
  risk_level: RiskLevel,
  risks: z.array(BriefRisk),
  review_focus: z.array(BriefFocusItem),
});
export type RiskBrief = z.infer<typeof RiskBrief>;

export const BriefCost = z.object({
  tokens_in: z.number().int(),
  tokens_out: z.number().int(),
  usd: z.number().nullable(),
});
export type BriefCost = z.infer<typeof BriefCost>;

// GET /pulls/:id/brief — the persisted record, not the bare artifact: the card
// needs head_sha for the stale indicator and cost/missing_inputs to survive a
// reload. Null when no brief has been computed yet.
export const GetBriefResponse = z
  .object({
    brief: RiskBrief,
    head_sha: z.string(),
    computed_at: z.string(),
    cost: BriefCost,
    missing_inputs: z.array(z.string()),
  })
  .nullable();
export type GetBriefResponse = z.infer<typeof GetBriefResponse>;

// POST /pulls/:id/brief/recompute
export const RecomputeBriefResponse = z.object({
  brief: RiskBrief,
  cost: BriefCost,
  grounding: z.object({
    kept: z.number().int(),
    dropped: z.array(z.object({ ref: BriefRef, reason: z.string() })),
  }),
  missing_inputs: z.array(z.string()),
});
export type RecomputeBriefResponse = z.infer<typeof RecomputeBriefResponse>;
