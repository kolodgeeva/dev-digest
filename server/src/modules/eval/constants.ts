/** Constants for the eval module (SPEC-03 — Eval Pipeline). */

/**
 * The defined empty-set convention for recall/precision/citation_accuracy
 * (AC-16): a metric whose denominator is zero (no `must_find` cases → recall;
 * no produced findings → precision/citation_accuracy) reports 1.0 rather than
 * dividing by zero / emitting NaN.
 */
export const EMPTY_METRIC = 1.0;

/**
 * Rate limit on `POST /agents/:id/eval-runs` — mirrors the manual review
 * trigger (`reviews/routes.ts`): each call fans out to one LLM call per case,
 * so repeated Run clicks must not spam the model (AC-9). Reused verbatim for
 * every eval run route (agent/skill, full-set/single-case).
 */
export const RUN_RATE_LIMIT = { max: 10, timeWindow: '1 minute' } as const;

/**
 * Generic system prompt for a BARE skill's eval run (AC-32, EC-16) — a skill
 * has no `system_prompt` of its own (that's an agent concept); this is the
 * minimal review framing the review engine needs so the skill's own body is
 * the thing actually under test. A skill with an empty body still completes a
 * run against this baseline prompt (EC-16 — not an error).
 */
export const BARE_SKILL_SYSTEM_PROMPT =
  'You are a meticulous code reviewer. Review the diff for bugs, security issues, ' +
  'and maintainability problems, citing the exact file and line for every finding.';

/** Feature-model id for resolving a bare skill's eval-run provider/model
 *  (`resolveFeatureModel`, server INSIGHTS 2026-06-22) — see `vendor/shared/contracts/platform.ts`. */
export const SKILL_EVAL_FEATURE_ID = 'skill_eval' as const;
