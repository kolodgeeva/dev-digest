import type { ContextFolderType, RepoContextRoots } from '@devdigest/shared';
import { CONTEXT_FILE_EXT } from './constants.js';

/**
 * Pure helpers for the project-context module — no I/O, no Fastify, no
 * Drizzle. The actual filesystem safety check (`resolve` + `realpath`
 * symlink escape) lives in `service.ts` (it needs the real clone root on
 * disk); these are the syntactic, input→output pieces of that decision plus
 * the discovery/resolver's pure list logic (folder-type mapping, dedupe).
 */

/**
 * Reject a stored/candidate path that is syntactically unsafe: absolute,
 * containing a `..` traversal segment, or a null byte. This is the FIRST,
 * cheap gate — callers still MUST additionally verify with `resolve` +
 * `realpath` against the actual clone root before ever reading the file
 * (symlink escape can't be caught by string inspection alone).
 */
export function isRepoRelativeSafe(relPath: string): boolean {
  if (!relPath || relPath.includes('\0')) return false;
  const posixPath = relPath.replace(/\\/g, '/');
  if (posixPath.startsWith('/') || /^[a-zA-Z]:\//.test(posixPath)) return false;
  const segments = posixPath.split('/');
  return segments.every((s) => s !== '..' && s !== '');
}

/** Only `.md` files are discoverable/attachable (spec Non-goals). */
export function isMarkdownPath(relPath: string): boolean {
  return relPath.toLowerCase().endsWith(CONTEXT_FILE_EXT);
}

/** Collapse a repo-relative path to a stable form for dedupe/lookup keys
    (forward slashes, no empty/`.` segments). Does NOT resolve `..` — unsafe
    paths are filtered out by `isRepoRelativeSafe` before this ever runs. */
export function normalizeRelPath(relPath: string): string {
  return relPath
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => s !== '' && s !== '.')
    .join('/');
}

/**
 * First-occurrence-wins dedupe by normalized path, preserving input order
 * (AC-13/EC-9: same resolved path via the agent + an inherited skill, or two
 * skills, is injected once — earliest occurrence wins).
 */
export function dedupeByPath<T extends { path: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const key = normalizeRelPath(item.path);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** Flatten a repo's root-folder config into `{name, folderType}` entries the
    discovery walker scans, in a stable specs→docs→insights order. */
export function flattenRoots(
  roots: RepoContextRoots,
): { name: string; folderType: ContextFolderType }[] {
  const kinds: ContextFolderType[] = ['specs', 'docs', 'insights'];
  return kinds.flatMap((folderType) => roots[folderType].map((name) => ({ name, folderType })));
}

/**
 * Map a discovered repo-relative path to its `folderType` by finding a configured
 * root folder name (`specs`/`docs`/`insights`, per-repo Q4) anywhere in its
 * directory chain — the `**​/{specs,docs,insights}/**` "any depth" match, so
 * `server/specs/x.md` counts, not only a root-level `specs/`. The shallowest
 * (outermost) matching directory wins; returns `null` when the file sits under no
 * configured root (it is then excluded from discovery — no bare-`.md` noise).
 */
export function folderTypeForPath(
  relPath: string,
  roots: RepoContextRoots,
): ContextFolderType | null {
  const byName = new Map<string, ContextFolderType>();
  for (const { name, folderType } of flattenRoots(roots)) {
    const seg = name.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    if (seg && !byName.has(seg)) byName.set(seg, folderType);
  }
  const segments = relPath.replace(/\\/g, '/').split('/');
  // Only ancestor directories qualify — exclude the file name itself.
  for (const seg of segments.slice(0, -1)) {
    const type = byName.get(seg);
    if (type) return type;
  }
  return null;
}

/**
 * Directories never descended into during discovery — VCS, dependencies, build
 * output, and caches. Keeps whole-repo `.md` discovery from surfacing vendored
 * or generated noise (e.g. `node_modules/**\/*.md`).
 */
const EXCLUDED_DIRS = new Set<string>([
  'node_modules',
  '.git',
  '.next',
  '.turbo',
  '.cache',
  'dist',
  'build',
  'out',
  'coverage',
]);

export function isExcludedDir(name: string): boolean {
  return EXCLUDED_DIRS.has(name);
}
