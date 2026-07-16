import { CiResultArtifact, type CiExport, type CiExportInput, type CiFailOn, type CiInstallation, type CiRun } from '@devdigest/shared';
import type { Container } from '../../platform/container.js';
import { NotFoundError, ValidationError } from '../../platform/errors.js';
import { CiRepository } from './repository.js';
import { buildAgentManifestYaml } from './manifest.js';
import { buildWorkflowYaml } from './workflow.js';
import {
  buildCiFiles,
  countCiBlockers,
  deriveCiRunStatus,
  parseRepoFullName,
  slugify,
  toCiInstallationDto,
  toCiRunDto,
} from './helpers.js';
import { CI_BRANCH, CI_COMMIT_MESSAGE, CI_PR_BODY, CI_PR_TITLE, RESULT_ARTIFACT_NAME } from './constants.js';

/**
 * `ci` module service (application layer) — export/generate/install +
 * manual-refresh ingest (SPEC-04). No Drizzle here (`CiRepository` owns that);
 * external calls go through `container.github()`/`container.readRunnerBundle()`
 * — never a concrete adapter constructed here. Cross-cutting agent/skill data
 * comes from `container.agentsRepo` (never a sibling-module import), per
 * server INSIGHTS 2026-06-22.
 */
export class CiService {
  private repo: CiRepository;

  constructor(private container: Container) {
    this.repo = new CiRepository(container.db);
  }

  /**
   * Generate the CI bundle for one agent and either open a PR with it
   * (`action='open_pr'`) or just return it (`action='files'`). Zero LLM
   * calls (Non-functional → Performance) — manifest/skill/workflow/memory
   * generation is pure string assembly.
   */
  async exportCi(workspaceId: string, agentId: string, input: CiExportInput): Promise<CiExport> {
    // AC-3 — only GitHub Actions is functionally supported; reject before any
    // generation or persistence.
    if (input.target !== 'gha') {
      throw new ValidationError(
        `Unsupported CI target "${input.target}" — only "gha" (GitHub Actions) is available`,
      );
    }

    const agent = await this.container.agentsRepo.getById(workspaceId, agentId);
    if (!agent) throw new NotFoundError('Agent not found');

    const linked = await this.container.agentsRepo.linkedSkills(agentId);
    const agentSlug = slugify(agent.name, agent.id);
    const seenSlugs = new Set<string>();
    const skillSources = linked.map(({ skill }) => {
      let slug = slugify(skill.name, skill.id);
      // Defensive de-dup for a same-name-slug collision (not spec-required —
      // EC-5's filename-collision risk is about the workflow file, accepted).
      if (seenSlugs.has(slug)) slug = skill.id;
      seenSlugs.add(slug);
      return { slug, body: skill.body };
    });

    // AC-7 — deterministic manifest generation, validated by the SAME
    // AgentManifest schema the frozen agent-runner re-parses in CI.
    const manifestYaml = buildAgentManifestYaml({
      name: agent.name,
      provider: agent.provider,
      model: agent.model,
      systemPrompt: agent.systemPrompt,
      skillSlugs: skillSources.map((s) => s.slug),
      strategy: agent.strategy,
      ciFailOn: agent.ciFailOn,
    });
    const workflowYaml = buildWorkflowYaml({ triggers: input.triggers, postAs: input.post_as });
    // I/O (reads agent-runner/dist/index.js) lives at the composition root —
    // buildCiFiles below stays a pure function (§10 of the plan).
    const runnerBundle = this.container.readRunnerBundle();

    const files = buildCiFiles({
      agentSlug,
      manifestYaml,
      skills: skillSources,
      runnerBundle,
      workflowYaml,
    });

    let prUrl: string | null = null;
    if (input.action === 'open_pr') {
      const repoRef = parseRepoFullName(input.repo);
      const github = await this.container.github();
      // Resolve the REAL default branch from GitHub — never trust a
      // locally-cached value (e.g. `repos.defaultBranch`, or the wizard's
      // `input.base`, which has no UI field and is always the Zod default
      // 'main'). A cached/guessed branch that doesn't match the repo's
      // actual default 404s on the git-refs fallback below for any repo not
      // literally named 'main'. See root INSIGHTS (2026-07-15).
      const base = await github.getDefaultBranch(repoRef);
      // AC-20 — reuse an already-open devdigest/ci PR instead of opening a 2nd.
      const existing = await github.findOpenPr(repoRef, CI_BRANCH);
      // AC-19 — ONE atomic commit onto devdigest/ci; never the default branch.
      await github.commitFiles(repoRef, {
        branch: CI_BRANCH,
        base,
        message: CI_COMMIT_MESSAGE,
        files: files.map((f) => ({ path: f.path, contents: f.contents })),
      });
      if (existing) {
        prUrl = existing.url;
      } else {
        const opened = await github.openPullRequest(repoRef, {
          title: CI_PR_TITLE,
          head: CI_BRANCH,
          base,
          body: CI_PR_BODY,
        });
        prUrl = opened.url;
      }
    }
    // action === 'files' → zero GitHub calls, files returned for zip/manual install (AC-21).

    // AC-22 — persist the installation (idempotent: re-exporting the same
    // agent+repo reuses the existing row rather than duplicating it).
    const installation =
      (await this.repo.findInstallationByAgentRepo(agentId, input.repo)) ??
      (await this.repo.insertInstallation({ agentId, repo: input.repo, targetType: 'gha' }));

    return {
      installation: toCiInstallationDto(installation),
      files,
      pr_url: prUrl,
    };
  }

  /** Installations for one agent (CI tab, AC-29). 404s when the agent isn't
   *  in this workspace — never trust the caller to have already scoped it. */
  async listInstallations(workspaceId: string, agentId: string): Promise<CiInstallation[]> {
    const agent = await this.container.agentsRepo.getById(workspaceId, agentId);
    if (!agent) throw new NotFoundError('Agent not found');
    const rows = await this.repo.listInstallationsForAgent(agentId);
    return rows.map(toCiInstallationDto);
  }

  /** Workspace-wide run list (CI Runs page, AC-28/30) or one agent's history
   *  (CI tab, AC-29) when `agentId` is given. */
  async listRuns(workspaceId: string, agentId?: string): Promise<CiRun[]> {
    if (agentId) {
      const agent = await this.container.agentsRepo.getById(workspaceId, agentId);
      if (!agent) throw new NotFoundError('Agent not found');
    }
    const rows = await this.repo.listCiRuns(workspaceId, agentId ? { agentId } : {});
    return rows.map(toCiRunDto);
  }

  /**
   * Poll GitHub (the user's own token, via `container.github()`) for newly
   * completed `pull_request` workflow runs on every installation in scope,
   * download + validate each artifact, and dual-write
   * `agent_runs`(source='ci') + `ci_runs`. Triggered ONLY by this explicit
   * call from a route — no background timer/interval, no public push
   * endpoint (AC-30a). Returns the newly-ingested runs.
   */
  async refreshCi(workspaceId: string, agentId?: string): Promise<CiRun[]> {
    let installations;
    if (agentId) {
      const agent = await this.container.agentsRepo.getById(workspaceId, agentId);
      if (!agent) throw new NotFoundError('Agent not found');
      installations = await this.repo.listInstallationsForAgent(agentId);
    } else {
      installations = await this.repo.listInstallationsForWorkspace(workspaceId);
    }
    if (installations.length === 0) return [];

    const github = await this.container.github();
    const ingested: CiRun[] = [];

    for (const installation of installations) {
      const repoRef = parseRepoFullName(installation.repo);
      const runs = await github.listWorkflowRuns(repoRef, {
        event: 'pull_request',
        status: 'completed',
      });

      for (const run of runs) {
        const githubRunId = String(run.runId);
        // AC-25a — idempotent per GitHub Actions run id.
        const already = await this.repo.findCiRunByGithubRunId(githubRunId);
        if (already) continue;

        const artifactText = await github.downloadRunArtifact(
          repoRef,
          run.runId,
          RESULT_ARTIFACT_NAME,
        );
        // The AC-14a guard skipped the runner step (no key) → nothing was
        // ever uploaded. Not an error — nothing to ingest for this run.
        if (artifactText == null) continue;

        let candidate: unknown;
        try {
          candidate = JSON.parse(artifactText);
        } catch {
          continue; // AC-25 — malformed/truncated artifact rejected atomically.
        }
        const parsed = CiResultArtifact.safeParse(candidate);
        if (!parsed.success) continue; // AC-25 — reject without partial writes.
        const artifact = parsed.data;

        const agentRow = await this.container.agentsRepo.getById(
          workspaceId,
          installation.agentId,
        );
        if (!agentRow) continue; // agent deleted since export — nothing to attribute this run to.

        const prNumber = run.prNumber ?? artifact.pr_number ?? null;
        const prId = prNumber
          ? await this.repo.findLocalPrId(workspaceId, installation.repo, prNumber)
          : null; // AC-27 — PR not locally known; ci_runs is still written below.

        const failOn = agentRow.ciFailOn as CiFailOn;
        const status = deriveCiRunStatus(artifact, failOn);
        const blockers = countCiBlockers(artifact, failOn);

        const { ciRun } = await this.repo.insertCiRunAndAgentRun({
          workspaceId,
          agentId: installation.agentId,
          ciInstallationId: installation.id,
          prId,
          prNumber,
          githubRunId,
          githubUrl: run.htmlUrl,
          ranAt: new Date(run.updatedAt),
          status,
          findingsCount: artifact.findings_count,
          costUsd: artifact.cost_usd,
          durationMs: artifact.duration_ms ?? null,
          blockers,
        });

        ingested.push(
          toCiRunDto({
            id: ciRun.id,
            ciInstallationId: ciRun.ciInstallationId,
            prNumber: ciRun.prNumber,
            ranAt: ciRun.ranAt,
            status: ciRun.status,
            findingsCount: ciRun.findingsCount,
            costUsd: ciRun.costUsd,
            githubUrl: ciRun.githubUrl,
            source: ciRun.source,
            durationMs: ciRun.durationMs,
            agentName: agentRow.name,
            repo: installation.repo,
          }),
        );
      }
    }

    return ingested;
  }
}
