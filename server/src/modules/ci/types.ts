import type { CiFailOn, Provider, ReviewStrategy } from '@devdigest/shared';

/**
 * Internal domain types for the `ci` module. Pure shapes only — no I/O, no
 * Drizzle, no Fastify (onion-architecture: domain stays pure).
 */

/** One linked skill, resolved to its slug + markdown body (ready to write as
 *  `.devdigest/skills/<slug>.md`). */
export interface CiSkillSource {
  slug: string;
  body: string;
}

/** Everything `manifest.ts` needs to build + serialize an `AgentManifest`. */
export interface CiManifestSource {
  name: string;
  provider: Provider;
  model: string;
  systemPrompt: string;
  /** Ordered skill slugs (matches the agent's linked-skill order). */
  skillSlugs: string[];
  strategy: ReviewStrategy;
  ciFailOn: CiFailOn;
}

/** Everything `workflow.ts` needs to render the GitHub Actions YAML. */
export interface CiWorkflowSource {
  triggers: string[];
  postAs: 'github_review' | 'pr_comment' | 'none';
}

/** Everything `helpers.ts#buildCiFiles` needs to assemble the full file set (AC-4). */
export interface BuildCiFilesInput {
  agentSlug: string;
  manifestYaml: string;
  skills: CiSkillSource[];
  /** Text contents of the bundled `agent-runner` `dist/index.js` — read by the
   *  service via the container's injected reader (I/O), passed in here so
   *  this stays a pure function (§10 of the plan). */
  runnerBundle: string;
  workflowYaml: string;
}

/** Row shape produced by `insertCiRunAndAgentRun`'s dual-write transaction —
 *  the exact ingest fields both `agent_runs` and `ci_runs` need (AC-26). */
export interface InsertCiRunAndAgentRunInput {
  workspaceId: string;
  agentId: string;
  ciInstallationId: string;
  /** null when the run's PR isn't locally known (AC-27) — still written. */
  prId: string | null;
  prNumber: number | null;
  githubRunId: string;
  githubUrl: string | null;
  ranAt: Date;
  status: string;
  findingsCount: number;
  costUsd: number | null;
  durationMs: number | null;
  blockers: number | null;
}
