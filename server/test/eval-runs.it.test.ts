/**
 * SPEC-03 Eval Pipeline — running the set (`POST/GET /agents/:id/eval-runs`,
 * `GET /agents/:id/eval-runs/compare`, `POST /agents/:id/eval-cases/:caseId/eval-run`).
 * Covers AC-6, AC-7, AC-8, AC-17, AC-17a, AC-18, AC-19, AC-20, AC-29/30 (single-case
 * run); EC-2 (empty set), EC-7 (malformed frozen diff), EC-8 (LLM failure
 * isolation), EC-11 (compare across agent versions). Testcontainers Postgres,
 * gated on Docker.
 *
 * Cases are inserted directly into `eval_cases` (not via the create-from-
 * finding route — that flow is covered by `test/eval-cases.it.test.ts`) so
 * each test controls the frozen `input_diff` / `expected_output` precisely.
 *
 * Rewritten 2026-07-11 for the canonical `expected_output: ExpectedFinding[]`
 * shape (Contracts §1).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockLLMProvider } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';
import type {
  ChatMessage,
  CompletionRequest,
  CompletionResult,
  ExpectedFinding,
  LLMProvider,
  ModelInfo,
  Review,
  StructuredRequest,
  StructuredResult,
} from '@devdigest/shared';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);

/** Touches src/config.ts lines 10-12 (line 11 added) — matches the fixture
 *  finding below so grounding keeps it. */
const DIFF = `diff --git a/src/config.ts b/src/config.ts
--- a/src/config.ts
+++ b/src/config.ts
@@ -10,3 +10,4 @@
   port: 3000,
+  stripeKey: "sk_live_xxx",
   redisUrl: x,`;

const REVIEW_FIXTURE: Review = {
  verdict: 'request_changes',
  summary: 'Hardcoded Stripe secret introduced.',
  score: 40,
  findings: [
    {
      id: 'f-1',
      severity: 'CRITICAL',
      category: 'security',
      title: 'Hardcoded Stripe secret key',
      file: 'src/config.ts',
      start_line: 11,
      end_line: 11,
      rationale: 'A live Stripe key is committed in source.',
      confidence: 0.95,
      kind: 'finding',
    },
  ],
};

const NO_FINDINGS_FIXTURE: Review = {
  verdict: 'approve',
  summary: 'Looks fine.',
  score: 90,
  findings: [],
};

/**
 * A provider that fails `completeStructured` ONLY when the prompt's task
 * line (`Eval case: <name>`, set by `runner.ts`) contains the given marker —
 * isolates a single case's LLM failure (EC-8) instead of failing the whole
 * run, so the test proves per-case isolation rather than a blanket failure.
 * A real boundary-level LLM stub (implements the `LLMProvider` port), not a
 * mock of the eval module under test.
 */
class SelectivelyFailingLLM implements LLMProvider {
  readonly id: 'openai' = 'openai';
  constructor(
    private failMarker: string,
    private fixture: Review,
  ) {}
  async listModels(): Promise<ModelInfo[]> {
    return [];
  }
  async complete(_req: CompletionRequest): Promise<CompletionResult> {
    throw new Error('not used by the eval runner');
  }
  async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const text = req.messages.map((m: ChatMessage) => m.content).join('\n');
    if (text.includes(this.failMarker)) {
      throw new Error('simulated model failure');
    }
    return {
      data: this.fixture as unknown as T,
      model: req.model,
      tokensIn: 100,
      tokensOut: 50,
      costUsd: 0.001,
      raw: JSON.stringify(this.fixture),
      attempts: 1,
    };
  }
  async embed(texts: string[]): Promise<number[][]> {
    return texts.map(() => []);
  }
}

/**
 * A minimal recording `LLMProvider` stub for `openrouter` (`MockLLMProvider`'s
 * own `id` field is typed `'openai' | 'anthropic'` only) — used for the
 * bare-skill run test so it can assert on the prompt content sent to the model
 * (AC-32: the skill's own body is injected) and on call count (resolved via
 * `resolveFeatureModel`, never an agent).
 */
class RecordingLLM implements LLMProvider {
  readonly id: 'openrouter' = 'openrouter';
  public calls: StructuredRequest<unknown>[] = [];
  constructor(private fixture: Review) {}
  async listModels(): Promise<ModelInfo[]> {
    return [];
  }
  async complete(_req: CompletionRequest): Promise<CompletionResult> {
    throw new Error('not used by the eval runner');
  }
  async completeStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.calls.push(req as StructuredRequest<unknown>);
    return {
      data: this.fixture as unknown as T,
      model: req.model,
      tokensIn: 100,
      tokensOut: 50,
      costUsd: 0.001,
      raw: JSON.stringify(this.fixture),
      attempts: 1,
    };
  }
  async embed(texts: string[]): Promise<number[][]> {
    return texts.map(() => []);
  }
}

d('SPEC-03 eval-runs (Testcontainers pg)', () => {
  let pg: PgFixture;
  let workspaceId: string;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
    const [ws] = await pg.handle.db.select().from(t.workspaces);
    workspaceId = ws!.id;
  });
  afterAll(async () => {
    await pg?.stop();
  });

  async function createAgent(app: Awaited<ReturnType<typeof buildApp>>, name: string) {
    const res = await app.inject({
      method: 'POST',
      url: '/agents',
      payload: { name, provider: 'openai', model: 'gpt-4.1', system_prompt: 'Review for security issues.' },
    });
    return res.json() as { id: string; version: number };
  }

  async function insertCase(
    ownerKind: 'agent' | 'skill',
    ownerId: string,
    name: string,
    inputDiff: string,
    expectedOutput: ExpectedFinding[],
  ) {
    const [row] = await pg.handle.db
      .insert(t.evalCases)
      .values({
        workspaceId,
        ownerKind,
        ownerId,
        name,
        inputDiff,
        inputMeta: {},
        expectedOutput,
      })
      .returning();
    return row!;
  }

  it('AC-6/7/17/17a/18: runs every case on its frozen input, isolating a malformed diff and an LLM failure as errored traces, and sums cost across the rest', async () => {
    const app = await buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: { llm: { openai: new SelectivelyFailingLLM('boom-case', REVIEW_FIXTURE) } },
    });
    const agent = await createAgent(app, 'Run Agent 1');

    await insertCase('agent', agent.id, 'case-must-find', DIFF, [{ file: 'src/config.ts', start_line: 11, end_line: 11 }]);
    await insertCase('agent', agent.id, 'case-expect-zero', DIFF, []);
    // EC-7: an unparseable frozen diff → errored trace, not a thrown 500.
    await insertCase('agent', agent.id, 'case-malformed-diff', '', [{ file: 'src/config.ts', start_line: 11, end_line: 11 }]);
    // EC-8: this case's task text matches the LLM stub's failure marker.
    await insertCase('agent', agent.id, 'boom-case', DIFF, [{ file: 'src/config.ts', start_line: 11, end_line: 11 }]);

    const res = await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-runs` });
    expect(res.statusCode).toBe(200);
    const run = res.json();

    // 2 cases errored (malformed diff + LLM failure); excluded from totals/denominators (AC-17a).
    expect(run.traces_errored).toBe(2);
    expect(run.traces_total).toBe(2);
    expect(run.traces_passed).toBe(1);
    // The must-find case is matched (pass); the expect-zero case's own fixture
    // finding lands on it too (the LLM stub returns the SAME finding for every
    // case) → it's a false positive there, so that case FAILS.
    expect(run.recall).toBe(1);
    expect(run.precision).toBe(0.5); // TP=1 (must-find case), FP=1 (expect-zero case)
    expect(run.citation_accuracy).toBe(1);
    // AC-18: summed cost — only the 2 successful cases billed (0.001 each);
    // errored cases cost 0, not null (never a live model call was billed).
    expect(run.cost_usd).toBeCloseTo(0.002, 5);
    expect(run.agent_version_id).toBe('1');

    // AC-17: one eval_runs row per case, persisted with a status distinguishing
    // pass/fail from errored (AC-17a).
    const history = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-runs` })).json();
    expect(history).toHaveLength(4);
    const byName = new Map(history.map((r: { case_name: string; status: string }) => [r.case_name, r.status]));
    expect(byName.get('case-must-find')).toBe('pass');
    expect(byName.get('case-expect-zero')).toBe('fail');
    expect(byName.get('case-malformed-diff')).toBe('errored');
    expect(byName.get('boom-case')).toBe('errored');

    await app.close();
  });

  it('AC-19/AC-20/EC-11: run history is chronological and a two-run compare labels each run by its agent_version_id with per-metric deltas', async () => {
    const app = await buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: { llm: { openai: new MockLLMProvider('openai', { structured: REVIEW_FIXTURE }) } },
    });
    const agent = await createAgent(app, 'Run Agent 2');
    await insertCase('agent', agent.id, 'compare-case', DIFF, [{ file: 'src/config.ts', start_line: 11, end_line: 11 }]);

    const runA = (await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-runs` })).json();
    expect(runA.agent_version_id).toBe('1');

    // A prompt edit bumps the agent's config version (mirrors A2's version-on-edit).
    const updated = (
      await app.inject({
        method: 'PUT',
        url: `/agents/${agent.id}`,
        payload: { system_prompt: 'Updated: review for security issues, be stricter.' },
      })
    ).json();
    expect(updated.version).toBe(2);

    const runB = (await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-runs` })).json();
    expect(runB.agent_version_id).toBe('2');

    // AC-19: chronological history, oldest first.
    const history = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-runs` })).json();
    expect(history).toHaveLength(2);
    expect(history[0].ran_at <= history[1].ran_at).toBe(true);
    const batchIds = [...new Set(history.map((r: { batch_id: string }) => r.batch_id))];
    expect(batchIds).toHaveLength(2);
    const [batchA, batchB] = batchIds as [string, string];

    // AC-20: compare returns both runs aligned + a per-metric delta (b − a).
    const compare = (
      await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-runs/compare?a=${batchA}&b=${batchB}` })
    ).json();
    expect(compare.a.agent_version_id).toBe('1');
    expect(compare.b.agent_version_id).toBe('2'); // EC-11: labelled by exact agent version
    expect(compare.delta.recall).toBeCloseTo(compare.b.recall - compare.a.recall, 5);
    expect(compare.delta.precision).toBeCloseTo(compare.b.precision - compare.a.precision, 5);
    expect(compare.delta.citation_accuracy).toBeCloseTo(compare.b.citation_accuracy - compare.a.citation_accuracy, 5);

    await app.close();
  });

  it('AC-8/EC-2: an empty eval set completes with traces_total=0, the empty-metric convention, and makes zero LLM calls', async () => {
    const llm = new MockLLMProvider('openai', { structured: REVIEW_FIXTURE });
    const app = await buildApp({ config: config(), db: pg.handle.db, overrides: { llm: { openai: llm } } });
    const agent = await createAgent(app, 'Empty Set Agent');

    const res = await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-runs` });
    expect(res.statusCode).toBe(200);
    const run = res.json();

    expect(run.traces_total).toBe(0);
    expect(run.traces_passed).toBe(0);
    expect(run.recall).toBe(1);
    expect(run.precision).toBe(1);
    expect(run.citation_accuracy).toBe(1);
    expect(run.cost_usd).toBeNull(); // EC-12: no billable call at all → null, not 0
    expect(llm.calls).toHaveLength(0); // no live PR data read, no model call (AC-6/AC-8)

    await app.close();
  });

  it('AC-29/30: a single-case run executes only that case, persists one row, and does not touch the rest of the set', async () => {
    const llm = new MockLLMProvider('openai', { structured: REVIEW_FIXTURE });
    const app = await buildApp({ config: config(), db: pg.handle.db, overrides: { llm: { openai: llm } } });
    const agent = await createAgent(app, 'Single Run Agent');

    const target = await insertCase('agent', agent.id, 'target-case', DIFF, [
      { file: 'src/config.ts', start_line: 11, end_line: 11 },
    ]);
    await insertCase('agent', agent.id, 'other-case', DIFF, [{ file: 'src/other.ts', start_line: 1, end_line: 1 }]);

    const res = await app.inject({ method: 'POST', url: `/agents/${agent.id}/eval-cases/${target.id}/eval-run` });
    expect(res.statusCode).toBe(200);
    const result = res.json();
    expect(result.case_id).toBe(target.id);
    expect(result.result.traces_total).toBe(1);
    expect(result.result.traces_passed).toBe(1);
    expect(llm.calls).toHaveLength(1); // only the target case ran, not the whole set

    const history = (await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-runs` })).json();
    expect(history).toHaveLength(1);
    expect(history[0].case_id).toBe(target.id);
    expect(history[0].batch_id).toBeNull(); // not part of a whole-set batch

    await app.close();
  });

  it('AC-31/32/EC-16: a skill-owned run executes with the skill applied, resolves its own model, and its batch has a null agent_id', async () => {
    const llm = new RecordingLLM(NO_FINDINGS_FIXTURE);
    const app = await buildApp({ config: config(), db: pg.handle.db, overrides: { llm: { openrouter: llm } } });
    const skillRes = await app.inject({
      method: 'POST',
      url: '/skills',
      // Empty-ish body — EC-16: a skill with minimal context still completes.
      payload: { name: 'Bare Skill', type: 'custom', body: 'Look for obvious bugs.' },
    });
    const skill = skillRes.json() as { id: string; version: number };

    await insertCase('skill', skill.id, 'skill-case', DIFF, []);

    const res = await app.inject({ method: 'POST', url: `/skills/${skill.id}/eval-runs` });
    expect(res.statusCode).toBe(200);
    const run = res.json();
    expect(run.traces_total).toBe(1);
    expect(run.traces_passed).toBe(1); // expect-zero case, agent produced nothing → passes
    expect(llm.calls).toHaveLength(1); // resolved via resolveFeatureModel, not an agent

    // The prompt sent to the LLM includes the skill's own body (AC-32).
    const promptText = llm.calls[0]!.messages.map((m) => m.content).join('\n');
    expect(promptText).toContain('Look for obvious bugs.');

    // The whole point of A2's owner-generalization: a skill batch's agent_id
    // MUST be null, never the skill's own id.
    const batches = await pg.handle.db.select().from(t.evalRunBatches);
    const skillBatch = batches.find((b) => b.ownerKind === 'skill' && b.ownerId === skill.id);
    expect(skillBatch).toBeDefined();
    expect(skillBatch!.agentId).toBeNull();

    await app.close();
  });
});
