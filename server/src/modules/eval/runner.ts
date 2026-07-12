import type { ExpectedFinding, LLMProvider } from '@devdigest/shared';
import { reviewPullRequest, type ReviewStrategy } from '@devdigest/reviewer-core';
import { parseUnifiedDiff } from '../../adapters/git/diff-parser.js';
import { normalizeExpectedOutput } from './helpers.js';
import type { EvalCaseRow } from './repository.js';
import type { ScoredCase } from './scoring.js';

/**
 * Per-case eval execution (extracted out of `service.ts` to avoid the
 * fat-orchestrator anti-pattern — mirrors `reviews/run-executor.ts`'s split
 * of diff-loading + the LLM call into their own file, kept separate from
 * persistence). Owns exactly two concerns: parsing the case's frozen
 * `input_diff` and invoking `reviewPullRequest` (reviewer-core). It does NOT
 * score (that's the pure `scoring.ts` leaf) and does NOT persist (that's
 * `EvalRepository`, called from `service.ts`).
 *
 * Owner-generalized 2026-07-11 (AC-31/AC-32, EC-16): the config is no longer
 * `Pick<AgentRow, …>` — it's the minimal shape EITHER an agent OR a bare skill
 * run resolves into (`EvalService.resolveRunConfig`), so the same function
 * drives both an agent's eval set and a skill's.
 */

/** The resolved inputs a case is run against — built by the caller
 *  (`EvalService`) from either an agent row (systemPrompt/model/strategy, no
 *  extra skill blocks — unchanged agent-path behavior) or a bare skill
 *  (a generic system prompt + the skill's own body as its one `skills` block,
 *  AC-32/EC-16). `id` + `version` are the owner's own — used for the
 *  session id and the batch's version-provenance label. */
export interface RunCaseConfig {
  id: string;
  systemPrompt: string;
  model: string;
  strategy: ReviewStrategy;
  /** Resolved skill body strings for the review engine's `## Skills / rules`
   *  block (NOT slugs) — empty/undefined omits the section. */
  skills?: string[];
}

export interface CaseRunSuccess {
  status: 'ok';
  scoredCase: ScoredCase;
  /** Findings kept/dropped by grounding for THIS case only (pooled by the caller). */
  groundingKept: number;
  groundingDropped: number;
  /** `ReviewOutcome.costUsd` — never recomputed (root INSIGHTS). */
  costUsd: number | null;
  durationMs: number;
}

export interface CaseRunFailure {
  status: 'errored';
  error: string;
  durationMs: number;
}

export type CaseRunResult = CaseRunSuccess | CaseRunFailure;

/**
 * Run ONE eval case against the resolved config's prompt/model/skills.
 * Isolates a per-case parse/model failure as a `CaseRunFailure`
 * (AC-17a/EC-7/EC-8) — the caller (`EvalService`) records it as an `errored`
 * trace and continues with the remaining cases; this function never throws.
 */
export async function runCase(
  config: RunCaseConfig,
  llm: LLMProvider,
  caseRow: EvalCaseRow,
): Promise<CaseRunResult> {
  const start = Date.now();
  try {
    const diff = parseUnifiedDiff(caseRow.inputDiff ?? '');
    if (diff.files.length === 0) throw new Error('Frozen diff is empty or unparseable');

    const expected: ExpectedFinding[] = normalizeExpectedOutput(caseRow.expectedOutput);
    const outcome = await reviewPullRequest({
      systemPrompt: config.systemPrompt,
      model: config.model,
      diff,
      llm,
      strategy: config.strategy,
      skills: config.skills,
      task: `Eval case: ${caseRow.name}`,
      sessionId: `eval:${config.id}:${caseRow.id}`,
    });

    return {
      status: 'ok',
      scoredCase: {
        case_id: caseRow.id,
        case_name: caseRow.name,
        expected,
        produced: outcome.review.findings,
      },
      groundingKept: outcome.review.findings.length,
      groundingDropped: outcome.dropped.length,
      costUsd: outcome.costUsd,
      durationMs: Date.now() - start,
    };
  } catch (err) {
    return { status: 'errored', error: (err as Error).message, durationMs: Date.now() - start };
  }
}
