import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { EvalExpectation, Finding } from '@devdigest/shared';
import { EMPTY_METRIC } from './constants.js';
import { match, rangesOverlap, score, type GroundingCounts, type ScoredCase } from './scoring.js';

/**
 * Unit coverage for the pure scoring module (SPEC-03 eval pipeline).
 * Covers AC-10 through AC-16a and EC-3 through EC-6. Written against the
 * REAL `score(cases: ScoredCase[], grounding: GroundingCounts)` signature
 * (a plan-verified, documented deviation from the spec's illustrative
 * `score(produced, expectations, grounding)` — see
 * `.claude/plans/eval-pipeline.md` §2), not the spec's illustrative one.
 */

function finding(overrides: Partial<Finding> & Pick<Finding, 'file' | 'start_line' | 'end_line'>): Finding {
  return {
    id: `f-${overrides.file}-${overrides.start_line}-${Math.random()}`,
    severity: 'WARNING',
    category: 'bug',
    title: 'a produced finding',
    rationale: 'because the model said so',
    confidence: 0.8,
    kind: 'finding',
    ...overrides,
  };
}

function mustFind(file: string, start: number, end: number): EvalExpectation {
  return { type: 'must_find', file, start_line: start, end_line: end };
}

function mustNotFlag(file: string, start: number, end: number): EvalExpectation {
  return { type: 'must_not_flag', file, start_line: start, end_line: end };
}

const NO_GROUNDING: GroundingCounts = { kept: 0, dropped: 0 };

describe('rangesOverlap + match (AC-11)', () => {
  it('overlaps iff the two inclusive ranges intersect, regardless of order', () => {
    expect(rangesOverlap(10, 12, 11, 15)).toBe(true); // partial overlap
    expect(rangesOverlap(10, 12, 12, 12)).toBe(true); // touching boundary
    expect(rangesOverlap(10, 12, 13, 15)).toBe(false); // disjoint
    expect(rangesOverlap(15, 11, 10, 12)).toBe(true); // reversed args still normalize
  });

  it('matches iff file is equal AND line ranges overlap', () => {
    const f = finding({ file: 'src/a.ts', start_line: 10, end_line: 12 });
    expect(match(f, mustFind('src/a.ts', 11, 20))).toBe(true);
    // same lines, different file → no match
    expect(match(f, mustFind('src/b.ts', 10, 12))).toBe(false);
    // same file, disjoint lines → no match
    expect(match(f, mustFind('src/a.ts', 50, 60))).toBe(false);
  });
});

describe('score() — recall / precision / citation_accuracy (AC-12..16a, EC-3..6)', () => {
  it('computes recall, precision, citation_accuracy and per-trace pass for a mixed set (AC-12,13,14,15)', () => {
    const mustFindCase: ScoredCase = {
      case_id: 'c1',
      case_name: 'must-find case',
      expectation: mustFind('src/a.ts', 10, 12),
      produced: [finding({ file: 'src/a.ts', start_line: 11, end_line: 11 })], // matches → TP
    };
    const mustNotFlagCase: ScoredCase = {
      case_id: 'c2',
      case_name: 'must-not-flag case',
      expectation: mustNotFlag('src/b.ts', 30, 32),
      // one finding hits the forbidden region (FP) plus one unrelated finding
      // elsewhere in the same case's own produced set (AC-16a: inert, not FP).
      produced: [
        finding({ file: 'src/b.ts', start_line: 31, end_line: 31 }),
        finding({ file: 'src/c.ts', start_line: 5, end_line: 5 }),
      ],
    };

    const result = score([mustFindCase, mustNotFlagCase], { kept: 3, dropped: 1 });

    expect(result.recall).toBe(1); // 1/1 must_find cases matched (AC-12)
    expect(result.precision).toBe(0.5); // TP=1, FP=1 → 1/(1+1) (AC-13)
    expect(result.citation_accuracy).toBe(0.75); // kept/(kept+dropped) = 3/4 (AC-14)
    expect(result.per_trace).toEqual([
      { name: 'must-find case', pass: true, expected: mustFindCase.expectation, actual: mustFindCase.produced },
      { name: 'must-not-flag case', pass: false, expected: mustNotFlagCase.expectation, actual: mustNotFlagCase.produced },
    ]); // AC-15
  });

  it('a must_find case with zero produced findings fails and contributes 0 to recall (EC-4)', () => {
    const c: ScoredCase = {
      case_id: 'c1',
      case_name: 'nothing produced',
      expectation: mustFind('src/a.ts', 10, 12),
      produced: [],
    };
    const result = score([c], NO_GROUNDING);
    expect(result.recall).toBe(0);
    expect(result.per_trace[0]!.pass).toBe(false);
    // no findings at all → precision/citation denominators are zero → empty convention
    expect(result.precision).toBe(EMPTY_METRIC);
    expect(result.citation_accuracy).toBe(EMPTY_METRIC);
  });

  it('empty denominators (no must_find cases, or no matched findings) report the 1.0 convention, never NaN (AC-16, EC-3)', () => {
    const onlyMustNotFlag: ScoredCase = {
      case_id: 'c1',
      case_name: 'only must_not_flag, nothing flagged',
      expectation: mustNotFlag('src/a.ts', 10, 12),
      produced: [],
    };
    const result = score([onlyMustNotFlag], NO_GROUNDING);
    expect(result.recall).toBe(EMPTY_METRIC); // no must_find cases at all
    expect(result.precision).toBe(EMPTY_METRIC); // TP=0, FP=0
    expect(result.citation_accuracy).toBe(EMPTY_METRIC); // kept=dropped=0
    expect(result.per_trace[0]!.pass).toBe(true); // nothing flagged → passes
    expect(Number.isNaN(result.recall)).toBe(false);
    expect(Number.isNaN(result.precision)).toBe(false);
    expect(Number.isNaN(result.citation_accuracy)).toBe(false);
  });

  it('an unmatched finding is inert — does not count against precision (AC-16a)', () => {
    const c: ScoredCase = {
      case_id: 'c1',
      case_name: 'must-find with a stray extra finding',
      expectation: mustFind('src/a.ts', 10, 12),
      produced: [
        finding({ file: 'src/a.ts', start_line: 11, end_line: 11 }), // matches → TP
        finding({ file: 'src/z.ts', start_line: 999, end_line: 999 }), // matches neither → inert
      ],
    };
    const result = score([c], NO_GROUNDING);
    // TP=1, FP=0 (the stray finding is inert, not a false positive) → precision = 1
    expect(result.precision).toBe(1);
  });

  it('multiple findings matching one must_find expectation: recall counts the case once, precision counts every match (EC-6)', () => {
    const c: ScoredCase = {
      case_id: 'c1',
      case_name: 'double match',
      expectation: mustFind('src/a.ts', 10, 20),
      produced: [
        finding({ file: 'src/a.ts', start_line: 11, end_line: 11 }),
        finding({ file: 'src/a.ts', start_line: 15, end_line: 15 }),
      ],
    };
    const result = score([c], NO_GROUNDING);
    expect(result.recall).toBe(1); // one must_find case, counted once (dedup at case level)
    expect(result.precision).toBe(1); // TP=2, FP=0 → 2/2
  });

  it('an empty case list with no grounding activity scores the full empty convention (mirrors the empty-set run path)', () => {
    const result = score([], NO_GROUNDING);
    expect(result).toEqual({
      recall: EMPTY_METRIC,
      precision: EMPTY_METRIC,
      citation_accuracy: EMPTY_METRIC,
      per_trace: [],
    });
  });
});

describe('zero LLM in scoring — import graph guard (AC-10, NFR "zero LLM in scoring")', () => {
  it('scoring.ts imports only @devdigest/shared + its own constants — no LLM/adapter/provider/db import', () => {
    const file = fileURLToPath(new URL('./scoring.ts', import.meta.url));
    const src = readFileSync(file, 'utf-8');
    const importSpecifiers = [...src.matchAll(/^import\s[^;]*?from\s+['"]([^'"]+)['"]/gm)].map((m) => m[1]!);

    // Sanity: the file does have imports (a vacuous pass would be meaningless).
    expect(importSpecifiers.length).toBeGreaterThan(0);

    for (const spec of importSpecifiers) {
      expect(spec).not.toMatch(/reviewer-core|adapters|platform\/container|drizzle|db\/schema|db\/client/i);
      expect(spec).not.toMatch(/\b(llm|openai|anthropic|openrouter)\b/i);
    }

    // Exact allow-list — the leaf module may depend only on the shared
    // contracts and its own sibling constants file.
    expect([...importSpecifiers].sort()).toEqual(['./constants.js', '@devdigest/shared']);
  });
});
