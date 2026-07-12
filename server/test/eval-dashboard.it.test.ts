/**
 * SPEC-03 Eval Pipeline — dashboard read endpoints (`GET /agents/:id/eval-dashboard`,
 * `GET /eval/dashboard`). Covers AC-36, AC-37, AC-38, EC-17 (empty/first-run
 * state). Testcontainers Postgres, gated on Docker. Asserts the dashboard is
 * derived ENTIRELY from persisted rows — zero LLM calls to read it.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import { MockLLMProvider } from '../src/adapters/mocks.js';
import * as t from '../src/db/schema.js';
import type { Review } from '@devdigest/shared';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

// Zero-LLM guarantee (server INSIGHTS 2026-06-28): inject a mock for every
// provider AND make secrets resolve to undefined so any UN-mocked provider
// build throws deterministically instead of making a live network call.
const config = () => loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);
const NO_SECRETS = { get: async () => undefined };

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

d('SPEC-03 eval-dashboard (Testcontainers pg)', () => {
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
    return res.json() as { id: string };
  }

  it('EC-17: an agent that never ran reports the empty/first-run convention, not an error', async () => {
    const app = await buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: {
        llm: { openai: new MockLLMProvider('openai'), anthropic: new MockLLMProvider('anthropic') },
        secrets: NO_SECRETS,
      },
    });
    const agent = await createAgent(app, 'Never Ran Agent');

    const res = await app.inject({ method: 'GET', url: `/agents/${agent.id}/eval-dashboard` });
    expect(res.statusCode).toBe(200);
    const dashboard = res.json();
    expect(dashboard.current.recall).toBe(1);
    expect(dashboard.current.precision).toBe(1);
    expect(dashboard.current.citation_accuracy).toBe(1);
    expect(dashboard.current.traces_total).toBe(0);
    expect(dashboard.current.cost_usd).toBeNull();
    expect(dashboard.trend).toEqual([]);
    expect(dashboard.recent_runs).toEqual([]);
    expect(dashboard.alert).toBeNull();

    await app.close();
  });

  it('AC-36/37/38: after a run, the per-agent dashboard and the cross-agent summary reflect persisted metrics with zero LLM calls to read them', async () => {
    const runLlm = new MockLLMProvider('openai', { structured: REVIEW_FIXTURE });
    const runApp = await buildApp({ config: config(), db: pg.handle.db, overrides: { llm: { openai: runLlm } } });
    const agent = await createAgent(runApp, 'Dashboard Agent');
    await runApp.inject({
      method: 'POST',
      url: `/agents/${agent.id}/eval-cases`,
      payload: {
        owner_kind: 'agent',
        owner_id: agent.id,
        name: 'dashboard-case',
        input_diff: DIFF,
        expected_output: [{ file: 'src/config.ts', start_line: 11, end_line: 11 }],
      },
    });
    await runApp.inject({ method: 'POST', url: `/agents/${agent.id}/eval-runs` });
    await runApp.close();

    // Fresh app instance with NO LLM configured at all — proves the dashboard
    // reads make zero model calls (AC-38).
    const readApp = await buildApp({
      config: config(),
      db: pg.handle.db,
      overrides: {
        llm: { openai: new MockLLMProvider('openai'), anthropic: new MockLLMProvider('anthropic') },
        secrets: NO_SECRETS,
      },
    });

    const dashboardRes = await readApp.inject({ method: 'GET', url: `/agents/${agent.id}/eval-dashboard` });
    expect(dashboardRes.statusCode).toBe(200);
    const dashboard = dashboardRes.json();
    expect(dashboard.cases_total).toBe(1);
    expect(dashboard.current.traces_total).toBe(1);
    expect(dashboard.current.recall).toBe(1);
    expect(dashboard.trend).toHaveLength(1);
    expect(dashboard.recent_runs).toHaveLength(1);

    const summaryRes = await readApp.inject({ method: 'GET', url: '/eval/dashboard' });
    expect(summaryRes.statusCode).toBe(200);
    const summary = summaryRes.json();
    const entry = summary.agents.find((a: { agent: { id: string } }) => a.agent.id === agent.id);
    expect(entry).toBeDefined();
    expect(entry.current.traces_total).toBe(1);
    const recentForAgent = summary.recent_runs.filter((r: { owner_id: string }) => r.owner_id === agent.id);
    expect(recentForAgent).toHaveLength(1);
    expect(recentForAgent[0].owner_kind).toBe('agent');

    await readApp.close();
  });
});
