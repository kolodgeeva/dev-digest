import type { EvalExpectation, LLMProvider } from '@devdigest/shared';
import { reviewPullRequest } from '@devdigest/reviewer-core';
import { parseUnifiedDiff } from '../../adapters/git/diff-parser.js';
import type { AgentRow } from '../../db/rows.js';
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
 */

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
 * Run ONE eval case against the agent's current prompt/model/skills. Isolates
 * a per-case parse/model failure as a `CaseRunFailure` (AC-17a/EC-7/EC-8) —
 * the caller (`EvalService.run`) records it as an `errored` trace and
 * continues with the remaining cases; this function never throws.
 */
export async function runCase(
  agent: Pick<AgentRow, 'id' | 'systemPrompt' | 'model' | 'strategy'>,
  llm: LLMProvider,
  caseRow: EvalCaseRow,
): Promise<CaseRunResult> {
  const start = Date.now();
  try {
    const diff = parseUnifiedDiff(caseRow.inputDiff ?? '');
    if (diff.files.length === 0) throw new Error('Frozen diff is empty or unparseable');

    const expectation = caseRow.expectedOutput as EvalExpectation;
    const outcome = await reviewPullRequest({
      systemPrompt: agent.systemPrompt,
      model: agent.model,
      diff,
      llm,
      strategy: agent.strategy,
      task: `Eval case: ${caseRow.name}`,
      sessionId: `eval:${agent.id}:${caseRow.id}`,
    });

    return {
      status: 'ok',
      scoredCase: {
        case_id: caseRow.id,
        case_name: caseRow.name,
        expectation,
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
