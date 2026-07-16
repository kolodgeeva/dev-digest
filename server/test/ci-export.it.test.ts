/**
 * Export to CI — `POST /agents/:id/export-ci` (SPEC-04). Covers AC-3, AC-7,
 * AC-19, AC-20, AC-21, AC-22, AC-23. Fully hermetic: `MockGitHubClient` (no
 * real GitHub calls), `overrides.secrets = { get: async () => undefined }` +
 * `MockLLMProvider` for every provider id (any accidental real-provider
 * construction throws `ConfigError` instead of hitting the network), and an
 * injected `readRunnerBundle` fixture (no dependency on a real
 * `agent-runner/dist/index.js` build). Asserts ZERO LLM calls at export time.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { eq } from 'drizzle-orm';
import { startPg, dockerAvailable, type PgFixture } from './helpers/pg.js';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { seed } from '../src/db/seed.js';
import * as t from '../src/db/schema.js';
import { MockGitHubClient, MockLLMProvider } from '../src/adapters/mocks.js';
import { AgentManifest } from '@devdigest/shared';

const hasDocker = await dockerAvailable();
const d = hasDocker ? describe : describe.skip;

if (!hasDocker) {
  // eslint-disable-next-line no-console
  console.warn('[ci-export] Docker not available — skipping integration tests.');
}

const RUNNER_BUNDLE_FIXTURE = 'console.log("mock bundled runner");\n';

d('POST /agents/:id/export-ci', () => {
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

  async function createAgentWithSkill(app: Awaited<ReturnType<typeof makeApp>>) {
    const agentRes = await app.inject({
      method: 'POST',
      url: '/agents',
      payload: {
        name: 'Security Reviewer',
        provider: 'openrouter',
        model: 'anthropic/claude-3.5-sonnet',
        system_prompt: 'You are a careful security reviewer.',
        strategy: 'single-pass',
        ci_fail_on: 'critical',
      },
    });
    expect(agentRes.statusCode).toBe(201);
    const agent = agentRes.json();

    const skillRes = await app.inject({
      method: 'POST',
      url: '/skills',
      payload: { name: 'OWASP Top 10', type: 'security', body: '# OWASP Top 10\nCheck for injection.' },
    });
    expect(skillRes.statusCode).toBe(201);
    const skill = skillRes.json();

    const linkRes = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/skills`,
      payload: { skill_id: skill.id },
    });
    expect(linkRes.statusCode).toBe(200);

    return agent;
  }

  it('AC-3 — rejects target !== "gha" without generating files or persisting', async () => {
    const github = new MockGitHubClient();
    const app = await makeApp(github);
    const agent = await createAgentWithSkill(app);

    const res = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/export-ci`,
      payload: { repo: 'acme/payments-api', target: 'circle', action: 'files' },
    });
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.statusCode).toBeLessThan(500);
    expect(github.committed).toHaveLength(0);

    const installs = await pg.handle.db
      .select()
      .from(t.ciInstallations)
      .where(eq(t.ciInstallations.agentId, agent.id));
    expect(installs).toHaveLength(0);
    await app.close();
  });

  it('AC-7 — the generated manifest deep-equals the agent\'s current config on re-parse', async () => {
    const github = new MockGitHubClient();
    const app = await makeApp(github);
    const agent = await createAgentWithSkill(app);

    const res = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/export-ci`,
      payload: { repo: 'acme/payments-api', target: 'gha', action: 'files' },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    const manifestFile = body.files.find((f: { path: string }) => f.path.startsWith('.devdigest/agents/'));
    expect(manifestFile).toBeDefined();

    const reparsed = AgentManifest.parse(parseYaml(manifestFile.contents));
    expect(reparsed.model).toBe(agent.model);
    expect(reparsed.system_prompt).toBe(agent.system_prompt);
    expect(reparsed.strategy).toBe(agent.strategy);
    expect(reparsed.ci_fail_on).toBe(agent.ci_fail_on);
    expect(reparsed.skills).toHaveLength(1);
    await app.close();
  });

  it('AC-4/AC-6 — file set includes the bundled runner + one editable workflow file', async () => {
    const github = new MockGitHubClient();
    const app = await makeApp(github);
    const agent = await createAgentWithSkill(app);

    const res = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/export-ci`,
      payload: { repo: 'acme/payments-api', target: 'gha', action: 'files' },
    });
    const files = res.json().files as { path: string; contents: string; editable: boolean }[];
    const runner = files.find((f) => f.path === '.devdigest/runner/index.js');
    expect(runner?.contents).toBe(RUNNER_BUNDLE_FIXTURE);
    expect(files.filter((f) => f.editable)).toHaveLength(1);
    expect(files.find((f) => f.editable)?.path).toBe('.github/workflows/devdigest-review.yml');
    await app.close();
  });

  it('AC-19 — open_pr commits to devdigest/ci and opens a PR, never the default branch', async () => {
    const github = new MockGitHubClient();
    const app = await makeApp(github);
    const agent = await createAgentWithSkill(app);

    const res = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/export-ci`,
      payload: { repo: 'acme/payments-api', target: 'gha', action: 'open_pr', base: 'main' },
    });
    expect(res.statusCode).toBe(201);
    expect(github.committed).toHaveLength(1);
    expect(github.committed[0]!.branch).toBe('devdigest/ci');
    expect(github.committed[0]!.base).toBe('main');
    expect(github.openedPrs).toHaveLength(1);
    expect(github.openedPrs[0]!.head).toBe('devdigest/ci');
    expect(github.openedPrs[0]!.base).toBe('main');
    expect(res.json().pr_url).not.toBeNull();
    await app.close();
  });

  it('AC-19 regression — resolves the REAL default branch from GitHub, ignoring a stale/wizard-hardcoded base', async () => {
    // A repo whose actual default branch is NOT 'main' (e.g. still on
    // 'master', or a locally-cached `repos.defaultBranch` that was never
    // synced from GitHub) — the wizard always sends base:'main' (no UI field
    // overrides it), so exportCi must resolve the real branch via
    // `github.getDefaultBranch`, not trust that input. Root INSIGHTS 2026-07-15.
    const github = new MockGitHubClient({ defaultBranch: 'trunk' });
    const app = await makeApp(github);
    const agent = await createAgentWithSkill(app);

    const res = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/export-ci`,
      payload: { repo: 'acme/payments-api', target: 'gha', action: 'open_pr', base: 'main' },
    });
    expect(res.statusCode).toBe(201);
    expect(github.committed[0]!.base).toBe('trunk');
    expect(github.openedPrs[0]!.base).toBe('trunk');
    await app.close();
  });

  it('AC-20 — re-exporting with an open devdigest/ci PR updates the branch, not a 2nd PR', async () => {
    const github = new MockGitHubClient();
    const app = await makeApp(github);
    const agent = await createAgentWithSkill(app);

    const first = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/export-ci`,
      payload: { repo: 'acme/payments-api', target: 'gha', action: 'open_pr' },
    });
    expect(first.statusCode).toBe(201);
    expect(github.openedPrs).toHaveLength(1);

    const second = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/export-ci`,
      payload: { repo: 'acme/payments-api', target: 'gha', action: 'open_pr' },
    });
    expect(second.statusCode).toBe(201);
    // A second COMMIT is fine (re-publish updates the branch); no 2nd PR.
    expect(github.committed).toHaveLength(2);
    expect(github.openedPrs).toHaveLength(1);
    expect(second.json().pr_url).toBe(first.json().pr_url);
    await app.close();
  });

  it('AC-21 — action="files" returns files and makes zero GitHub calls', async () => {
    const github = new MockGitHubClient();
    const app = await makeApp(github);
    const agent = await createAgentWithSkill(app);

    const res = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/export-ci`,
      payload: { repo: 'acme/payments-api', target: 'gha', action: 'files' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().pr_url).toBeNull();
    expect(res.json().files.length).toBeGreaterThan(0);
    expect(github.committed).toHaveLength(0);
    expect(github.openedPrs).toHaveLength(0);
    await app.close();
  });

  it('AC-22 — persists a ci_installations row and returns the CiExport envelope', async () => {
    const github = new MockGitHubClient();
    const app = await makeApp(github);
    const agent = await createAgentWithSkill(app);

    const res = await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/export-ci`,
      payload: { repo: 'acme/payments-api', target: 'gha', action: 'files' },
    });
    const body = res.json();
    expect(body.installation).toMatchObject({
      agent_id: agent.id,
      repo: 'acme/payments-api',
      target_type: 'gha',
    });

    const rows = await pg.handle.db
      .select()
      .from(t.ciInstallations)
      .where(eq(t.ciInstallations.agentId, agent.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.repo).toBe('acme/payments-api');
    await app.close();
  });

  it('AC-23 — "Fail CI on" persists via the existing PUT /agents/:id endpoint', async () => {
    const github = new MockGitHubClient();
    const app = await makeApp(github);
    const agent = await createAgentWithSkill(app);
    expect(agent.ci_fail_on).toBe('critical');

    const updated = await app.inject({
      method: 'PUT',
      url: `/agents/${agent.id}`,
      payload: { ci_fail_on: 'any' },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().ci_fail_on).toBe('any');

    const fetched = await app.inject({ method: 'GET', url: `/agents/${agent.id}` });
    expect(fetched.json().ci_fail_on).toBe('any');
    await app.close();
  });

  it('makes ZERO LLM calls during export generation (Inputs: deterministic, 0 LLM calls)', async () => {
    const github = new MockGitHubClient();
    const mockLlm = new MockLLMProvider('openai');
    const config = loadConfig({ ...process.env, NODE_ENV: 'test' } as NodeJS.ProcessEnv);
    const app = await buildApp({
      config,
      db: pg.handle.db,
      overrides: {
        github,
        secrets: { get: async () => undefined },
        llm: { openai: mockLlm, anthropic: mockLlm, openrouter: mockLlm },
        readRunnerBundle: () => RUNNER_BUNDLE_FIXTURE,
      },
    });
    const agent = await createAgentWithSkill(app);

    await app.inject({
      method: 'POST',
      url: `/agents/${agent.id}/export-ci`,
      payload: { repo: 'acme/payments-api', target: 'gha', action: 'open_pr' },
    });
    expect(mockLlm.calls).toHaveLength(0);
    await app.close();
  });
});
