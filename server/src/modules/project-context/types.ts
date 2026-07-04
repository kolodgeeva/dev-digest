import type { ContextDocument, ContextFolderType, SpecRead } from '@devdigest/shared';

/**
 * Project Context Folder (SPEC-01) — domain types (pure; no I/O, no Fastify,
 * no Drizzle) plus the module's facade port.
 */

/** A markdown document found on disk, before the `usedByAgents` aggregation
    (a DB-derived display field) is merged in by the service. */
export interface DiscoveredDoc {
  path: string;
  folderType: ContextFolderType;
  bytes: number;
  tokens: number;
}

/** One attached document skipped at run time, and why — never fails the run
    (AC-16); the caller (run-executor) surfaces these in the Live Log. */
export interface SkippedDoc {
  path: string;
  reason: string;
}

/** Result of resolving + reading one agent's project context for a run. */
export interface ResolvedProjectContext {
  /** Injected document contents, in final (deduped, budget-applied) order —
      fed straight into `reviewPullRequest`'s `specs` slot. */
  specs: string[];
  /** Same order as `specs`; what the run trace's `specs_read` reports. */
  specsRead: SpecRead[];
  /** Documents that were attached but not injected (unreadable, escaping the
      clone, or dropped by the token budget), with a human-readable reason. */
  skipped: SkippedDoc[];
}

/**
 * The project-context facade (mirrors `RepoIntel`, `repo-intel/types.ts`).
 * `reviews/run-executor.ts` and the agents/skills editors code against this
 * interface; tests inject a mock via `ContainerOverrides.projectContext`.
 */
export interface ProjectContext {
  /** Discovery listing for the Project Context page (workspace-scoped).
      Degrades to `[]` when the repo has no clone yet (EC-11). */
  listDocuments(workspaceId: string, repoId: string): Promise<ContextDocument[]>;
  /** On-disk content of one discovered/attached document; `null` when the
      repo has no clone, the path is unreadable, or it escapes the clone
      root. */
  preview(workspaceId: string, repoId: string, path: string): Promise<string | null>;
  /** Deterministic token count for arbitrary text — no model call (AC-19). */
  countTokens(text: string): number;
  /**
   * Run-time resolve (US-5/US-7): the agent's own attachments + those
   * inherited from its ENABLED linked skills (in skill order), deduped by
   * resolved repo-relative path (first occurrence wins), read from the
   * clone, budget-applied in order. Degrades to an empty result — never
   * throws — when there's no clone / no attachments (EC-5, EC-11).
   */
  resolveForRun(repoId: string, agentId: string): Promise<ResolvedProjectContext>;
}
