import type { RepoContextRoots } from '@devdigest/shared';

/**
 * Project Context Folder (SPEC-01) — constants for the discovery reader and
 * the run-time resolver.
 */

/** Default per-repo root-folder config, matching the `repos.context_roots`
    column default (Q4). Used only as a defensive fallback — the column is
    NOT NULL with this exact default, so this should always be redundant. */
export const DEFAULT_CONTEXT_ROOTS: RepoContextRoots = {
  specs: ['specs'],
  docs: ['docs'],
  insights: ['insights'],
};

/**
 * Default token budget for the injected `## Project context` set (spec
 * Non-functional §, "default ≈ 4,000 tokens"). In-order fill; overflow is a
 * deterministic skip, never a mid-document truncation (AC-15).
 */
export const DEFAULT_CONTEXT_TOKEN_BUDGET = 4000;

/** Only markdown documents are discoverable/attachable (spec Non-goals). */
export const CONTEXT_FILE_EXT = '.md';
