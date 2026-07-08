import type { EvalExpectation, Finding } from '@devdigest/shared';
import { EMPTY_METRIC } from './constants.js';

/**
 * Pure, code-only scoring for the eval pipeline (SPEC-03). Zero LLM/adapter/DB
 * imports — this is the leaf domain module the plan calls out as MUST make no
 * model calls (AC-10, NFR "zero LLM in scoring"); only `@devdigest/shared`
 * (Zod-inferred data types) is imported.
 *
 * A "run" batches N independent cases (one frozen diff + one expectation
 * each); every function here is deterministic given its inputs — no clock, no
 * randomness, no I/O.
 */

/** True iff the two 1-indexed line ranges intersect (inclusive on both ends). */
export function rangesOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number,
): boolean {
  const aLo = Math.min(aStart, aEnd);
  const aHi = Math.max(aStart, aEnd);
  const bLo = Math.min(bStart, bEnd);
  const bHi = Math.max(bStart, bEnd);
  return aLo <= bHi && bLo <= aHi;
}

/**
 * A finding matches an expectation iff the file is the same AND the line
 * ranges overlap (AC-11).
 */
export function match(finding: Finding, expectation: EvalExpectation): boolean {
  return (
    finding.file === expectation.file &&
    rangesOverlap(finding.start_line, finding.end_line, expectation.start_line, expectation.end_line)
  );
}

/** One eval case's inputs to scoring: its expectation + the findings the
 *  agent produced (after grounding) for THIS case's own frozen diff. */
export interface ScoredCase {
  /** Stable id for `per_trace` de-duplication (not rendered). */
  case_id: string;
  case_name: string;
  expectation: EvalExpectation;
  /** Grounded (kept) findings produced for this case's own frozen input. */
  produced: Finding[];
}

/** Pooled grounding counts across every case in the run (AC-14). Counts, not
 *  Finding[] — score() never needs to inspect a dropped finding's content. */
export interface GroundingCounts {
  kept: number;
  dropped: number;
}

export interface PerTraceResult {
  name: string;
  pass: boolean;
  expected: unknown;
  actual: unknown;
}

export interface ScoreResult {
  recall: number;
  precision: number;
  citation_accuracy: number;
  per_trace: PerTraceResult[];
}

/**
 * Score a run over a set of cases (AC-12/13/14/15/16/16a).
 *
 * - recall = (must_find cases matched by ≥1 of their own produced findings) ÷
 *   (must_find cases total). Empty denominator → EMPTY_METRIC (AC-12, AC-16).
 * - precision = TP ÷ (TP + FP): TP = produced findings matching their case's
 *   `must_find` expectation; FP = produced findings matching their case's
 *   `must_not_flag` expectation. A finding that matches neither is INERT — it
 *   does not count against precision (AC-13, AC-16a). Empty denominator →
 *   EMPTY_METRIC.
 * - citation_accuracy = kept ÷ (kept + dropped) from the pooled grounding
 *   counts (AC-14). Empty denominator → EMPTY_METRIC.
 * - per_trace: one entry per case — a `must_find` case passes iff matched; a
 *   `must_not_flag` case passes iff NOT matched (AC-15).
 *
 * Matching is scoped to each case's OWN produced findings (never cross-case):
 * every case already ran against its own independently-frozen diff fragment
 * (AC-7), so a finding can only plausibly speak to its own case's expectation.
 */
export function score(cases: ScoredCase[], grounding: GroundingCounts): ScoreResult {
  const per_trace: PerTraceResult[] = [];
  let mustFindTotal = 0;
  let mustFindMatched = 0;
  let truePositives = 0;
  let falsePositives = 0;

  for (const c of cases) {
    const matched = c.produced.some((f) => match(f, c.expectation));

    if (c.expectation.type === 'must_find') {
      mustFindTotal += 1;
      if (matched) mustFindMatched += 1;
      truePositives += c.produced.filter((f) => match(f, c.expectation)).length;
    } else {
      falsePositives += c.produced.filter((f) => match(f, c.expectation)).length;
    }

    const pass = c.expectation.type === 'must_find' ? matched : !matched;
    per_trace.push({ name: c.case_name, pass, expected: c.expectation, actual: c.produced });
  }

  const recall = mustFindTotal === 0 ? EMPTY_METRIC : mustFindMatched / mustFindTotal;
  const precisionDenominator = truePositives + falsePositives;
  const precision = precisionDenominator === 0 ? EMPTY_METRIC : truePositives / precisionDenominator;
  const citationDenominator = grounding.kept + grounding.dropped;
  const citation_accuracy = citationDenominator === 0 ? EMPTY_METRIC : grounding.kept / citationDenominator;

  return { recall, precision, citation_accuracy, per_trace };
}
