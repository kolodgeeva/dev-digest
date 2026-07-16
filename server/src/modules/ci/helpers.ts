import {
  CiFile,
  type CiFailOn,
  type CiInstallation,
  type CiResultArtifact,
  type CiRun,
  type CiRunStatus,
  type CiTarget,
  type RepoRef,
} from '@devdigest/shared';
import {
  MANIFEST_DIR,
  SKILLS_DIR,
  MEMORY_PATH,
  RUNNER_PATH,
  WORKFLOW_PATH,
} from './constants.js';
import type { BuildCiFilesInput } from './types.js';
import type { CiInstallationRow, CiRunJoinRow } from './repository.js';

/**
 * Pure domain helpers for the `ci` module: file-set assembly + DB row → DTO
 * mappers. No I/O, no Fastify, no Drizzle (onion-architecture: domain stays
 * pure) — the runner-bundle TEXT is passed in as a parameter by the service,
 * which is the one place allowed to read it from disk (§10 of the plan).
 */

/**
 * Deterministic, URL/filename-safe slug from a display name. Falls back to
 * `fallback` (typically the row id) when the name has no slug-able
 * characters (e.g. an all-emoji or all-CJK name), so a filename is never empty.
 */
export function slugify(name: string, fallback: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug.length > 0 ? slug : fallback;
}

/** Parse `"owner/name"` into a `RepoRef`. Throws on malformed input — the
 *  route's Zod schema only checks non-empty, so this is the real shape gate. */
export function parseRepoFullName(fullName: string): RepoRef {
  const parts = fullName.split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(`Invalid repo "${fullName}" — expected "owner/name"`);
  }
  return { owner: parts[0], name: parts[1] };
}

/**
 * Assemble the exact CI file set (AC-4): one agent manifest, one file per
 * linked skill, an empty memory file (AC-5), the bundled runner, and the
 * (only) editable workflow file (AC-6).
 */
export function buildCiFiles(input: BuildCiFilesInput): CiFile[] {
  const files = [
    {
      path: `${MANIFEST_DIR}/${input.agentSlug}.yaml`,
      contents: input.manifestYaml,
      editable: false,
    },
    ...input.skills.map((skill) => ({
      path: `${SKILLS_DIR}/${skill.slug}.md`,
      contents: skill.body,
      editable: false,
    })),
    {
      // AC-5: empty for a fresh agent — zero entries, reserved for a later feature.
      path: MEMORY_PATH,
      contents: '',
      editable: false,
    },
    {
      path: RUNNER_PATH,
      contents: input.runnerBundle,
      editable: false,
    },
    {
      // AC-6: the ONLY editable file.
      path: WORKFLOW_PATH,
      contents: input.workflowYaml,
      editable: true,
    },
  ];
  return files.map((f) => CiFile.parse(f));
}

/** Map a persisted `ci_installations` row to the public `CiInstallation` DTO. */
export function toCiInstallationDto(row: CiInstallationRow): CiInstallation {
  return {
    id: row.id,
    agent_id: row.agentId,
    repo: row.repo,
    target_type: row.targetType as CiTarget,
    installed_at: row.installedAt.toISOString(),
  };
}

/**
 * How many of an ingested artifact's findings trip the CI gate under
 * `failOn` — mirrors `reviewer-core`'s `countBlockers` rule (severity rank ≥
 * the gate minimum) but works off the artifact's AGGREGATE counts, since
 * `CiResultArtifact` carries counts, not individual findings.
 */
export function countCiBlockers(
  artifact: Pick<CiResultArtifact, 'critical' | 'warning' | 'suggestion'>,
  failOn: CiFailOn,
): number {
  const critical = artifact.critical ?? 0;
  const warning = artifact.warning ?? 0;
  const suggestion = artifact.suggestion ?? 0;
  switch (failOn) {
    case 'never':
      return 0;
    case 'critical':
      return critical;
    case 'warning':
      return critical + warning;
    case 'any':
      return critical + warning + suggestion;
    default:
      return 0;
  }
}

/**
 * Derive a display `CiRunStatus` for an ingested artifact (AC-26/28) — a
 * zero-finding run is `no_findings`; otherwise `failed` iff the gate would
 * have triggered `REQUEST_CHANGES` (AC-24's deterministic rule, re-applied
 * here for DISPLAY only — the actual exit-code/post decision already
 * happened inside the frozen `agent-runner`).
 */
export function deriveCiRunStatus(artifact: CiResultArtifact, failOn: CiFailOn): CiRunStatus {
  if (artifact.findings_count === 0) return 'no_findings';
  return countCiBlockers(artifact, failOn) > 0 ? 'failed' : 'succeeded';
}

/** Map a joined `ci_runs` row (+ its owning agent's name) to the public `CiRun` DTO. */
export function toCiRunDto(row: CiRunJoinRow): CiRun {
  return {
    id: row.id,
    ci_installation_id: row.ciInstallationId,
    pr_number: row.prNumber,
    ran_at: row.ranAt ? row.ranAt.toISOString() : null,
    status: row.status,
    findings_count: row.findingsCount,
    cost_usd: row.costUsd,
    github_url: row.githubUrl,
    source: row.source,
    agent: row.agentName ?? null,
    duration_s: row.durationMs != null ? row.durationMs / 1000 : null,
    repo: row.repo,
  };
}
