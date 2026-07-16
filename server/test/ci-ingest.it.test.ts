/**
 * Export to CI — ingest (`POST /ci/refresh`, SPEC-04). Covers AC-25, AC-25a,
 * AC-26, AC-27, AC-28, AC-29, AC-30, AC-30a. Fully hermetic: `MockGitHubClient`
 * fixtures drive `listWorkflowRuns`/`downloadRunArtifact` (no real GitHub
 * calls); `overrides.secrets`/`overrides.llm` prove 0 LLM calls.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';
import type { WorkflowRunMeta } from '@devdigest/shared';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[ci-ingest] Docker not available — skipping integration tests.');
}

const RUNNER_BUNDLE_FIXTURE = 'console.log("mock bundled runner");\n';

function runMeta(overrides: Partial<WorkflowRunMeta> = {}): WorkflowRunMeta {
  const runId = overrides.runId ?? 1001;
  return {
    runId,
    prNumber: 42,
    htmlUrl: `https://github.com/acme/payments-api/actions/runs/${runId}`,
    headSha: 'a1b2c3d4',
    conclusion: 'success',
    createdAt: '2026-07-10T00:00:00Z',
    updatedAt: '2026-07-10T00:05:00Z',
    ...overrides,
  };
}

const VALID_ARTIFACT = JSON.stringify({
  findings_count: 2,
  critical: 1,
  warning: 1,
  suggestion: 0,
  cost_usd: 0.015,
  duration_ms: 4200,
  agent: 'Security Reviewer',
  version: '1',
  pr_number: 42,
});

d('POST /ci/refresh — ingest', () => {
  let pg: PgFixture;

  beforeAll(async () => {
    pg = await startPg();
    await seed(pg.handle.db);
  });
  afterAll(async () => {
    await pg?.stop();
  });

  function makeApp(github: MockGitHubClient) {
    const config = loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);
    const mockLlm = new MockLLMProvider('openai');
    return buildApp({
      config,
      db: pg.handle.db,
      overrides: {
        github,
        secrets: { get: async () => undefined },
        llm: { openai: mockLlm, anthropic: mockLlm, openrouter: mockLlm },
        readRunnerBundle: () => RUNNER_BUNDLE_FIXTURE,
      },
    });
  }

  /** Create an agent + a `ci_installations` row for it via the real export
   *  flow (action='files' — no GitHub call, but persists the installation
   *  exactly like a real export would). */
  async function createInstalledAgent(app: Awaited<ReturnType<typeof makeApp>>, repo: string) {
    const agentRes = await app.inject({
      method: 'POST',
      url: '/agents',
      payload: {
        name: 'Security Reviewer',
        provider: 'openrouter',
        model: 'anthropic/claude-3.5-sonnet',
        system_prompt: 'Review carefully.',
      },
    });
    const agent = agentRes.json();
    const exportRes = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/export-ci`,
      payload: { repo, target: 'gha', action: 'files' },
    });
    const installationId = exportRes.json().installation.id as string;
    return { agent, installationId };
  }

  it('AC-25 — a malformed artifact is rejected without any partial write', async () => {
    const github = new MockGitHubClient({
      workflowRuns: [runMeta({ runId: 2001 })],
      artifacts: { 2001: JSON.stringify({ not: 'a valid artifact' }) },
    });
    const app = await makeApp(github);
    const { agent } = await createInstalledAgent(app, 'acme/malformed-repo');

    const res = await app.inject({ method: 'POST', url: '/ci/refresh', payload: { agent_id: agent.id } });
    expect(res.statusCode).toBe(200);
    expect(res.json().runs).toHaveLength(0);

    const ciRuns = await pg.handle.db.select().from(t.ciRuns).where(eq(t.ciRuns.githubRunId, '2001'));
    expect(ciRuns).toHaveLength(0);
    const agentRuns = await pg.handle.db
      .select()
      .from(t.agentRuns)
      .where(and(eq(t.agentRuns.agentId, agent.id), eq(t.agentRuns.source, 'ci')));
    expect(agentRuns).toHaveLength(0);
    await app.close();
  });

  it('AC-25a — re-ingesting the same Actions run id is idempotent (no duplicates)', async () => {
    const github = new MockGitHubClient({
      workflowRuns: [runMeta({ runId: 3001 })],
      artifacts: { 3001: VALID_ARTIFACT },
    });
    const app = await makeApp(github);
    const { agent } = await createInstalledAgent(app, 'acme/idempotent-repo');

    const first = await app.inject({ method: 'POST', url: '/ci/refresh', payload: { agent_id: agent.id } });
    expect(first.json().runs).toHaveLength(1);

    const second = await app.inject({ method: 'POST', url: '/ci/refresh', payload: { agent_id: agent.id } });
    expect(second.json().runs).toHaveLength(0); // already ingested — nothing new

    const ciRuns = await pg.handle.db.select().from(t.ciRuns).where(eq(t.ciRuns.githubRunId, '3001'));
    expect(ciRuns).toHaveLength(1);
    await app.close();
  });

  it('AC-26 — a valid artifact writes BOTH agent_runs(source=ci) and ci_runs', async () => {
    const github = new MockGitHubClient({
      workflowRuns: [runMeta({ runId: 4001 })],
      artifacts: { 4001: VALID_ARTIFACT },
    });
    const app = await makeApp(github);
    const { agent, installationId } = await createInstalledAgent(app, 'acme/dual-write-repo');

    const res = await app.inject({ method: 'POST', url: '/ci/refresh', payload: { agent_id: agent.id } });
    expect(res.json().runs).toHaveLength(1);

    const [ciRun] = await pg.handle.db.select().from(t.ciRuns).where(eq(t.ciRuns.githubRunId, '4001'));
    expect(ciRun).toMatchObject({
      ciInstallationId: installationId,
      prNumber: 42,
      findingsCount: 2,
      costUsd: 0.015,
      source: 'ci',
    });

    const [agentRun] = await pg.handle.db
      .select()
      .from(t.agentRuns)
      .where(and(eq(t.agentRuns.agentId, agent.id), eq(t.agentRuns.source, 'ci')));
    expect(agentRun).toBeDefined();
    expect(agentRun!.findingsCount).toBe(2);
    expect(agentRun!.costUsd).toBe(0.015);
    await app.close();
  });

  it('AC-27 — an unknown PR still writes ci_runs, with agent_runs.pr_id = null', async () => {
    const github = new MockGitHubClient({
      workflowRuns: [runMeta({ runId: 5001, prNumber: 999 })],
      artifacts: { 5001: VALID_ARTIFACT },
    });
    const app = await makeApp(github);
    // No local pull_requests row exists for #999 in this repo.
    const { agent } = await createInstalledAgent(app, 'acme/unknown-pr-repo');

    const res = await app.inject({ method: 'POST', url: '/ci/refresh', payload: { agent_id: agent.id } });
    expect(res.json().runs).toHaveLength(1);

    const [ciRun] = await pg.handle.db.select().from(t.ciRuns).where(eq(t.ciRuns.githubRunId, '5001'));
    expect(ciRun).toBeDefined();
    expect(ciRun!.prNumber).toBe(999);

    const [agentRun] = await pg.handle.db
      .select()
      .from(t.agentRuns)
      .where(and(eq(t.agentRuns.agentId, agent.id), eq(t.agentRuns.source, 'ci')));
    expect(agentRun!.prId).toBeNull();
    await app.close();
  });

  it('AC-28/AC-30 — GET /ci/runs carries the full persisted record shape after reload', async () => {
    const github = new MockGitHubClient({
      workflowRuns: [runMeta({ runId: 6001 })],
      artifacts: { 6001: VALID_ARTIFACT },
    });
    const app = await makeApp(github);
    const { agent } = await createInstalledAgent(app, 'acme/list-envelope-repo');
    await app.inject({ method: 'POST', url: '/ci/refresh', payload: { agent_id: agent.id } });

    // Simulate "after reload" — a fresh GET, no refresh call involved.
    const res = await app.inject({ method: 'GET', url: `/ci/runs?agent_id=${agent.id}` });
    expect(res.statusCode).toBe(200);
    const runs = res.json();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      pr_number: 42,
      status: 'failed', // ci_fail_on default 'critical', artifact has 1 critical finding
      findings_count: 2,
      cost_usd: 0.015,
      github_url: 'https://github.com/acme/payments-api/actions/runs/6001',
      source: 'ci',
      agent: 'Security Reviewer',
    });
    expect(runs[0].duration_s).toBeCloseTo(4.2);
    await app.close();
  });

  it('AC-29 — the agent CI tab envelope lists installations + this agent\'s run history', async () => {
    const github = new MockGitHubClient({
      workflowRuns: [runMeta({ runId: 7001 })],
      artifacts: { 7001: VALID_ARTIFACT },
    });
    const app = await makeApp(github);
    const { agent } = await createInstalledAgent(app, 'acme/agent-tab-repo');
    await app.inject({ method: 'POST', url: '/ci/refresh', payload: { agent_id: agent.id } });

    const res = await app.inject({ method: 'GET', url: `/agents/${agent.id}/ci` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.installations).toHaveLength(1);
    expect(body.installations[0].repo).toBe('acme/agent-tab-repo');
    expect(body.runs).toHaveLength(1);
    await app.close();
  });

  it('AC-30a — ingest happens ONLY on explicit refresh; export alone writes zero ci_runs', async () => {
    const github = new MockGitHubClient({
      workflowRuns: [runMeta({ runId: 8001 })],
      artifacts: { 8001: VALID_ARTIFACT },
    });
    const app = await makeApp(github);
    await createInstalledAgent(app, 'acme/no-auto-poll-repo');

    // No refresh call made — nothing should have been ingested.
    const ciRuns = await pg.handle.db.select().from(t.ciRuns).where(eq(t.ciRuns.githubRunId, '8001'));
    expect(ciRuns).toHaveLength(0);
    await app.close();
  });
});
