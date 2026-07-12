import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ExpectedFinding, Finding } from '@devdigest/shared';
import { normalizeExpectedOutput } from './helpers.js';
import { EMPTY_METRIC } from './constants.js';
import { match, rangesOverlap, score, type GroundingCounts, type ScoredCase } from './scoring.js';

/**
 * Unit coverage for the pure scoring module (SPEC-03 eval pipeline).
 * Rewritten 2026-07-11 for the canonical `ExpectedFinding[]` expected_output
 * shape (Contracts §1) — an expectation is now an ARRAY per case, not the
 * retired single-region `EvalExpectation` union. Covers AC-10 through AC-16a,
 * EC-3 through EC-6, and EC-14 (the legacy normalize shim). Written against the
 * REAL `score(cases: ScoredCase[], grounding: GroundingCounts)` signature (a
 * plan-verified, documented deviation from the spec's illustrative
 * `score(produced, expectations, grounding)` — see
 * `.claude/plans/eval-pipeline-reopened.md` §8/A3), not the spec's illustrative one.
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

function mustFind(file: string, start: number, end: number): ExpectedFinding {
  return { file, start_line: start, end_line: end };
}

const NO_GROUNDING: GroundingCounts = { kept: 0, dropped: 0 };

describe('rangesOverlap + match (AC-11)', () => {
  it('overlaps iff the two inclusive ranges intersect, regardless of order', () => {
    expect(rangesOverlap(10, 12, 11, 15)).toBe(true); // partial overlap
    expect(rangesOverlap(10, 12, 12, 12)).toBe(true); // touching boundary
    expect(rangesOverlap(10, 12, 13, 15)).toBe(false); // disjoint
    expect(rangesOverlap(15, 11, 10, 12)).toBe(true); // reversed args still normalize
  });

  it('matches iff file is equal AND line ranges overlap; severity/category/title are irrelevant', () => {
    const f = finding({ file: 'src/a.ts', start_line: 10, end_line: 12 });
    expect(match(f, mustFind('src/a.ts', 11, 20))).toBe(true);
    // same lines, different file → no match
    expect(match(f, mustFind('src/b.ts', 10, 12))).toBe(false);
    // same file, disjoint lines → no match
    expect(match(f, mustFind('src/a.ts', 50, 60))).toBe(false);
    // an entry with no end_line is treated as [start_line, start_line]
    expect(match(f, { file: 'src/a.ts', start_line: 11 })).toBe(true);
    expect(match(f, { file: 'src/a.ts', start_line: 50 })).toBe(false);
    // severity/category/title never participate in matching (Contracts §1)
    expect(match(f, { file: 'src/a.ts', start_line: 11, severity: 'CRITICAL', category: 'security', title: 'x' })).toBe(
      true,
    );
  });
});

describe('score() — recall / precision / citation_accuracy (AC-12..16a, EC-3..6)', () => {
  it('computes recall, precision, citation_accuracy and per-trace pass for a mixed set (AC-12,13,14,15)', () => {
    const mustFindCase: ScoredCase = {
      case_id: 'c1',
      case_name: 'must-find case',
      expected: [mustFind('src/a.ts', 10, 12)],
      produced: [finding({ file: 'src/a.ts', start_line: 11, end_line: 11 })], // matches → TP
    };
    const expectZeroCase: ScoredCase = {
      case_id: 'c2',
      case_name: 'expect-zero case',
      expected: [], // former must_not_flag — expect zero findings anywhere on this case
      // any produced finding on an expect-zero case is a FP (AC-13), regardless
      // of where it lands (AC-16a: only [] cases contribute FP).
      produced: [
        finding({ file: 'src/b.ts', start_line: 31, end_line: 31 }),
        finding({ file: 'src/c.ts', start_line: 5, end_line: 5 }),
      ],
    };

    const result = score([mustFindCase, expectZeroCase], { kept: 3, dropped: 1 });

    expect(result.recall).toBe(1); // 1/1 expected entries matched (AC-12)
    expect(result.precision).toBeCloseTo(1 / 3, 5); // TP=1, FP=2 → 1/(1+2) (AC-13)
    expect(result.citation_accuracy).toBe(0.75); // kept/(kept+dropped) = 3/4 (AC-14)
    expect(result.per_trace).toEqual([
      { name: 'must-find case', pass: true, expected: mustFindCase.expected, actual: mustFindCase.produced },
      { name: 'expect-zero case', pass: false, expected: expectZeroCase.expected, actual: expectZeroCase.produced },
    ]); // AC-15
  });

  it('a must-find case with zero produced findings fails and contributes 0 to recall (EC-4)', () => {
    const c: ScoredCase = {
      case_id: 'c1',
      case_name: 'nothing produced',
      expected: [mustFind('src/a.ts', 10, 12)],
      produced: [],
    };
    const result = score([c], NO_GROUNDING);
    expect(result.recall).toBe(0);
    expect(result.per_trace[0]!.pass).toBe(false);
    // no findings at all → precision/citation denominators are zero → empty convention
    expect(result.precision).toBe(EMPTY_METRIC);
    expect(result.citation_accuracy).toBe(EMPTY_METRIC);
  });

  it('empty denominators (no expected entries anywhere, or no matched findings) report the 1.0 convention, never NaN (AC-16, EC-3)', () => {
    const onlyExpectZero: ScoredCase = {
      case_id: 'c1',
      case_name: 'only expect-zero, nothing flagged',
      expected: [],
      produced: [],
    };
    const result = score([onlyExpectZero], NO_GROUNDING);
    expect(result.recall).toBe(EMPTY_METRIC); // no expected entries at all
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
      expected: [mustFind('src/a.ts', 10, 12)],
      produced: [
        finding({ file: 'src/a.ts', start_line: 11, end_line: 11 }), // matches → TP
        finding({ file: 'src/z.ts', start_line: 999, end_line: 999 }), // matches neither → inert
      ],
    };
    const result = score([c], NO_GROUNDING);
    // TP=1, FP=0 (the stray finding is inert, not a false positive) → precision = 1
    expect(result.precision).toBe(1);
  });

  it('multiple findings matching one expected entry: recall counts the entry once, precision counts every match (EC-6)', () => {
    const c: ScoredCase = {
      case_id: 'c1',
      case_name: 'double match',
      expected: [mustFind('src/a.ts', 10, 20)],
      produced: [
        finding({ file: 'src/a.ts', start_line: 11, end_line: 11 }),
        finding({ file: 'src/a.ts', start_line: 15, end_line: 15 }),
      ],
    };
    const result = score([c], NO_GROUNDING);
    expect(result.recall).toBe(1); // one expected entry, counted once (dedup at entry level)
    expect(result.precision).toBe(1); // TP=2, FP=0 → 2/2
  });

  it('a case can assert MULTIPLE must-find regions and passes only when EVERY entry is matched (AC-15, new in the 2026-07-11 revision)', () => {
    const partiallyMatched: ScoredCase = {
      case_id: 'c1',
      case_name: 'two expected entries, only one matched',
      expected: [mustFind('src/a.ts', 10, 12), mustFind('src/b.ts', 20, 22)],
      produced: [finding({ file: 'src/a.ts', start_line: 11, end_line: 11 })],
    };
    const result = score([partiallyMatched], NO_GROUNDING);
    expect(result.per_trace[0]!.pass).toBe(false); // NOT every entry matched
    expect(result.recall).toBe(0.5); // 1 of 2 expected entries matched

    const fullyMatched: ScoredCase = {
      case_id: 'c2',
      case_name: 'two expected entries, both matched',
      expected: [mustFind('src/a.ts', 10, 12), mustFind('src/b.ts', 20, 22)],
      produced: [
        finding({ file: 'src/a.ts', start_line: 11, end_line: 11 }),
        finding({ file: 'src/b.ts', start_line: 21, end_line: 21 }),
      ],
    };
    const both = score([fullyMatched], NO_GROUNDING);
    expect(both.per_trace[0]!.pass).toBe(true);
    expect(both.recall).toBe(1);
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

describe('normalizeExpectedOutput — legacy shim (EC-14)', () => {
  it('passes a canonical ExpectedFinding[] through unchanged', () => {
    const value = [{ file: 'src/a.ts', start_line: 10, end_line: 12 }];
    expect(normalizeExpectedOutput(value)).toEqual(value);
  });

  it('normalizes a legacy must_find union to a single-entry array', () => {
    const legacy = { type: 'must_find', file: 'src/a.ts', start_line: 10, end_line: 12 };
    expect(normalizeExpectedOutput(legacy)).toEqual([{ file: 'src/a.ts', start_line: 10, end_line: 12 }]);
  });

  it('normalizes a legacy must_not_flag union to the empty array', () => {
    const legacy = { type: 'must_not_flag', file: 'src/a.ts', start_line: 10, end_line: 12 };
    expect(normalizeExpectedOutput(legacy)).toEqual([]);
  });

  it('normalizes null/undefined/garbage to the empty array (never throws)', () => {
    expect(normalizeExpectedOutput(null)).toEqual([]);
    expect(normalizeExpectedOutput(undefined)).toEqual([]);
    expect(normalizeExpectedOutput('garbage')).toEqual([]);
    expect(normalizeExpectedOutput({ foo: 'bar' })).toEqual([]);
  });

  it('drops invalid entries out of an otherwise-array value defensively', () => {
    expect(normalizeExpectedOutput([{ file: 'src/a.ts', start_line: 10 }, { garbage: true }])).toEqual([
      { file: 'src/a.ts', start_line: 10 },
    ]);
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
