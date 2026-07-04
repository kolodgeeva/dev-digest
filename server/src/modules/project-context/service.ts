import { readFile, readdir, realpath } from 'node:fs/promises';
import type { Dirent } from 'node:fs';
import { join, relative, resolve as resolvePath, sep } from 'node:path';
import type { Container } from '../../platform/container.js';
import type { ContextDocument, RepoContextRoots, SpecRead } from '@devdigest/shared';
import { ProjectContextRepository } from './repository.js';
import { DEFAULT_CONTEXT_TOKEN_BUDGET } from './constants.js';
import {
  dedupeByPath,
  folderTypeForPath,
  isExcludedDir,
  isMarkdownPath,
  isRepoRelativeSafe,
} from './helpers.js';
import type { DiscoveredDoc, ProjectContext, ResolvedProjectContext, SkippedDoc } from './types.js';

/**
 * Project Context Folder (SPEC-01) — reader/discovery + run-time resolver.
 *
 * NO `llm`/`resolveAvailableLlm` import anywhere in this file — that absence
 * IS the zero-LLM guarantee (AC-19). Discovery, preview, token counting, and
 * resolution are all deterministic filesystem + `container.tokenizer` work.
 *
 * Path safety (AC-3/AC-16/EC-4/EC-6): every candidate file is validated with
 * `resolve()` (rejects `..`/absolute escapes) THEN `realpath()` (rejects a
 * symlink whose target escapes the clone) before it is ever read. Discovery
 * additionally never follows a symlinked directory while walking (mirrors
 * `repo-intel/pipeline/walk.ts`'s `walkClone`), and `resolveSafeAbsolute`
 * re-validates the final candidate regardless — defense in depth.
 */
export class ProjectContextService implements ProjectContext {
  private repo: ProjectContextRepository;

  constructor(private container: Container) {
    this.repo = new ProjectContextRepository(container.db);
  }

  // ---- Discovery (US-1) -----------------------------------------------------

  /** Discovery listing for the Project Context page. Degrades to `[]` when
      the repo has no clone yet (EC-11). */
  async listDocuments(workspaceId: string, repoId: string): Promise<ContextDocument[]> {
    const basics = await this.repo.getRepoBasics(workspaceId, repoId);
    if (!basics?.clonePath) return [];
    const discovered = await this.discover(basics.clonePath, basics.contextRoots);
    const usedByMap = await this.repo.usedByAgentsCounts(
      workspaceId,
      discovered.map((d) => d.path),
    );
    return discovered.map((d) => ({ ...d, usedByAgents: usedByMap.get(d.path) ?? 0 }));
  }

  /** On-disk content of one document, read fresh (EC-7). `null` when there's
      no clone, the path is unreadable, or it resolves outside the clone. */
  async preview(workspaceId: string, repoId: string, path: string): Promise<string | null> {
    const basics = await this.repo.getRepoBasics(workspaceId, repoId);
    if (!basics?.clonePath) return null;
    const safe = await resolveSafeAbsolute(basics.clonePath, path);
    if (!safe) return null;
    return readFile(safe, 'utf8').catch(() => null);
  }

  /** Deterministic token count via the shared tokenizer port — no model call. */
  countTokens(text: string): number {
    return this.container.tokenizer.count(text);
  }

  /** Walk the WHOLE clone (skipping build/VCS/dependency dirs) and collect every
      `.md` that sits under a configured `specs`/`docs`/`insights` root at ANY
      depth (`**​/{specs,docs,insights}/**​/*.md`) — e.g. `server/specs/x.md`, not
      only a root-level `specs/`. Files under no configured root are skipped. */
  private async discover(
    cloneRoot: string,
    roots: RepoContextRoots,
  ): Promise<DiscoveredDoc[]> {
    const out: DiscoveredDoc[] = [];
    const seen = new Set<string>();
    await this.walkMarkdown(cloneRoot, cloneRoot, roots, out, seen);
    return out;
  }

  private async walkMarkdown(
    cloneRoot: string,
    absDir: string,
    roots: RepoContextRoots,
    out: DiscoveredDoc[],
    seen: Set<string>,
  ): Promise<void> {
    let entries: Dirent[];
    try {
      entries = (await readdir(absDir, { withFileTypes: true })) as Dirent[];
    } catch {
      return; // unreadable directory — skip cleanly (mirrors walkClone)
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue; // never follow symlinks (loops, escape, perf)
      const abs = join(absDir, entry.name);

      if (entry.isDirectory()) {
        if (isExcludedDir(entry.name)) continue; // skip node_modules/.git/dist/… noise
        await this.walkMarkdown(cloneRoot, abs, roots, out, seen);
        continue;
      }
      if (!entry.isFile() || !isMarkdownPath(entry.name)) continue;

      const rel = relative(cloneRoot, abs).split(sep).join('/');
      if (seen.has(rel)) continue;

      // Only `.md` sitting under a specs/docs/insights root (at ANY depth) is
      // discoverable — skip anything else BEFORE reading it (perf: don't read
      // every README/CHANGELOG in the repo).
      const folderType = folderTypeForPath(rel, roots);
      if (folderType === null) continue;

      // Defense in depth (AC-3): re-validate the final candidate resolves
      // inside the clone root even though we never followed a symlink here.
      const safe = await resolveSafeAbsolute(cloneRoot, rel);
      if (!safe) continue;

      let content: string;
      try {
        content = await readFile(safe, 'utf8');
      } catch {
        continue; // unreadable — skip (AC-4)
      }
      if (content.includes('\0')) continue; // binary — skip (AC-4)

      seen.add(rel);
      out.push({
        path: rel,
        folderType,
        bytes: Buffer.byteLength(content, 'utf8'),
        tokens: this.container.tokenizer.count(content),
      });
    }
  }

  // ---- Run-time resolver (US-5/US-7) -----------------------------------------

  /**
   * Resolve one agent's project context for a run: its own attachments +
   * those inherited from its ENABLED linked skills (in skill order), deduped
   * by resolved path (first occurrence wins), read from the clone, and
   * budget-applied in order. Never throws — degrades to an empty result
   * (EC-5, EC-11) so a project-context failure can never fail the run.
   */
  async resolveForRun(repoId: string, agentId: string): Promise<ResolvedProjectContext> {
    const empty: ResolvedProjectContext = { specs: [], specsRead: [], skipped: [] };

    const basics = await this.repo.getRepoBasicsById(repoId);
    if (!basics?.clonePath) return empty;
    const clonePath = basics.clonePath;

    const [agentDocs, skillDocGroups] = await Promise.all([
      this.repo.agentContextDocs(agentId),
      this.repo.enabledSkillContextDocs(agentId),
    ]);

    // Merge order (AC-11): the agent's own docs first, then each enabled
    // skill's docs in skill order (skillDocGroups is already ordered).
    const merged = [...agentDocs, ...skillDocGroups.flat()];

    // A syntactically-unsafe stored path can never be injected regardless of
    // dedupe (AC-3/AC-16) — drop it before computing the dedupe key.
    const safeCandidates = merged.filter((d) => isRepoRelativeSafe(d.path));
    const deduped = dedupeByPath(safeCandidates);

    const specs: string[] = [];
    const specsRead: SpecRead[] = [];
    const skipped: SkippedDoc[] = [];
    let budgetUsed = 0;
    let overflowed = false;

    for (const doc of deduped) {
      if (overflowed) {
        skipped.push({ path: doc.path, reason: 'token budget exceeded' });
        continue;
      }

      const safeAbs = await resolveSafeAbsolute(clonePath, doc.path);
      if (!safeAbs) {
        skipped.push({ path: doc.path, reason: 'resolves outside the clone (or missing)' });
        continue;
      }

      let content: string;
      try {
        content = await readFile(safeAbs, 'utf8');
      } catch {
        skipped.push({ path: doc.path, reason: 'unreadable (deleted or moved)' });
        continue;
      }

      const tokens = this.container.tokenizer.count(content);
      if (budgetUsed + tokens > DEFAULT_CONTEXT_TOKEN_BUDGET) {
        overflowed = true;
        skipped.push({ path: doc.path, reason: 'token budget exceeded' });
        continue;
      }

      budgetUsed += tokens;
      specs.push(content);
      specsRead.push({ path: doc.path, tokens });
    }

    return { specs, specsRead, skipped };
  }
}

/**
 * Validate a repo-relative candidate path resolves INSIDE `cloneRoot` — first
 * the syntactic gate (`isRepoRelativeSafe`), then `resolve()` prefix check
 * (rejects `..`/absolute escapes), then `realpath()` on both sides (rejects a
 * symlink whose target escapes the clone; also doubles as the
 * existence/readability check — a missing/broken path throws here and this
 * returns `null`). Returns the REAL absolute path to read, or `null`.
 */
async function resolveSafeAbsolute(cloneRoot: string, relPath: string): Promise<string | null> {
  if (!isRepoRelativeSafe(relPath)) return null;
  const candidate = resolvePath(cloneRoot, relPath);
  const rootWithSep = cloneRoot.endsWith(sep) ? cloneRoot : cloneRoot + sep;
  if (candidate !== cloneRoot && !candidate.startsWith(rootWithSep)) return null;
  try {
    const [realCandidate, realRoot] = await Promise.all([
      realpath(candidate),
      realpath(cloneRoot),
    ]);
    const realRootWithSep = realRoot.endsWith(sep) ? realRoot : realRoot + sep;
    if (realCandidate !== realRoot && !realCandidate.startsWith(realRootWithSep)) return null;
    return realCandidate;
  } catch {
    return null;
  }
}
