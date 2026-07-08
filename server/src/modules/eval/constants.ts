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
 * so repeated Run clicks must not spam the model (AC-9).
 */
export const RUN_RATE_LIMIT = { max: 10, timeWindow: '1 minute' } as const;
