import type { ExpectedFinding, Finding } from '@devdigest/shared';
import { EMPTY_METRIC } from './constants.js';

/**
 * Pure, code-only scoring for the eval pipeline (SPEC-03). Zero LLM/adapter/DB
 * imports — this is the leaf domain module the plan calls out as MUST make no
 * model calls (AC-10, NFR "zero LLM in scoring"); only `@devdigest/shared`
 * (Zod-inferred data types) is imported.
 *
 * Rewritten 2026-07-11 (SPEC-03 revision) for the canonical `ExpectedFinding[]`
 * expected_output shape (Contracts §1) — an expectation is now an ARRAY per
 * case, not a single `{type, file, start_line, end_line}` union entry:
 *   `[]`          → "expect ZERO findings" (the old `must_not_flag`) — every
 *                   produced finding on that case is a false positive.
 *   `[e1, e2, …]` → the case passes iff EVERY entry is matched by ≥1 produced
 *                   finding (a case can now assert MULTIPLE must-find regions).
 *
 * A "run" batches N independent cases (one frozen diff + one expected-findings
 * array each); every function here is deterministic given its inputs — no
 * clock, no randomness, no I/O.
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
 * A finding matches an expected-finding entry iff the file is the same AND the
 * line ranges overlap (AC-11). An entry with no `end_line` is treated as the
 * single-line range `[start_line, start_line]`; `severity`/`category`/`title`
 * are display/authoring-only and never participate in matching.
 */
export function match(finding: Finding, entry: ExpectedFinding): boolean {
  return (
    finding.file === entry.file &&
    rangesOverlap(finding.start_line, finding.end_line, entry.start_line, entry.end_line ?? entry.start_line)
  );
}

/** One eval case's inputs to scoring: its expected-findings array (`[]` =
 *  expect zero) + the findings the agent produced (after grounding) for THIS
 *  case's own frozen diff. */
export interface ScoredCase {
  /** Stable id for `per_trace` de-duplication (not rendered). */
  case_id: string;
  case_name: string;
  expected: ExpectedFinding[];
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
 * - recall = (expected-finding entries, across all cases, matched by ≥1 of
 *   their own case's produced findings) ÷ (total expected-finding entries
 *   across all cases). Empty-array (`[]`) cases contribute zero entries
 *   (AC-12). Empty denominator → EMPTY_METRIC (AC-16).
 * - precision = TP ÷ (TP + FP): TP = produced findings that match ≥1 expected
 *   entry of their own case; FP = produced findings on a case whose expected
 *   array is empty (`[]`, an expect-zero case). A finding that matches NONE of
 *   its own (non-empty) case's entries is INERT — it does not count against
 *   precision (AC-13, AC-16a). Empty denominator → EMPTY_METRIC.
 * - citation_accuracy = kept ÷ (kept + dropped) from the pooled grounding
 *   counts (AC-14). Empty denominator → EMPTY_METRIC.
 * - per_trace: one entry per case — a non-empty-expected case passes iff EVERY
 *   entry is matched; an empty-expected (`[]`) case passes iff the case
 *   produced NO finding (AC-15).
 *
 * Matching is scoped to each case's OWN produced findings (never cross-case):
 * every case already ran against its own independently-frozen diff fragment
 * (AC-7), so a finding can only plausibly speak to its own case's expectation.
 */
export function score(cases: ScoredCase[], grounding: GroundingCounts): ScoreResult {
  const per_trace: PerTraceResult[] = [];
  let expectedTotal = 0;
  let expectedMatched = 0;
  let truePositives = 0;
  let falsePositives = 0;

  for (const c of cases) {
    if (c.expected.length === 0) {
      // Expect-zero case (former `must_not_flag`) — every produced finding is
      // a false positive; passes iff the agent produced NOTHING (AC-15).
      falsePositives += c.produced.length;
      per_trace.push({ name: c.case_name, pass: c.produced.length === 0, expected: c.expected, actual: c.produced });
      continue;
    }

    expectedTotal += c.expected.length;
    let allMatched = true;
    for (const entry of c.expected) {
      const matched = c.produced.some((f) => match(f, entry));
      if (matched) expectedMatched += 1;
      else allMatched = false;
    }
    // TP counts each PRODUCED finding once, iff it matches ≥1 of this case's
    // expected entries (a finding matching zero entries is inert — AC-16a).
    truePositives += c.produced.filter((f) => c.expected.some((entry) => match(f, entry))).length;
    per_trace.push({ name: c.case_name, pass: allMatched, expected: c.expected, actual: c.produced });
  }

  const recall = expectedTotal === 0 ? EMPTY_METRIC : expectedMatched / expectedTotal;
  const precisionDenominator = truePositives + falsePositives;
  const precision = precisionDenominator === 0 ? EMPTY_METRIC : truePositives / precisionDenominator;
  const citationDenominator = grounding.kept + grounding.dropped;
  const citation_accuracy = citationDenominator === 0 ? EMPTY_METRIC : grounding.kept / citationDenominator;

  return { recall, precision, citation_accuracy, per_trace };
}
