import type { ContextAttachment, ContextDocument } from "@devdigest/shared";

/** Attached document paths in prompt order (ascending `order`). */
export function orderedPaths(links: ContextAttachment[]): string[] {
  return [...links].sort((a, b) => a.order - b.order).map((l) => l.path);
}

/**
 * Move `fromPath` to sit at `toPath`'s position within `paths`, preserving the
 * rest. Used by drag-to-reorder. Returns the input unchanged when either path
 * is absent or they're already the same slot (no needless re-render / persist).
 */
export function reorder(paths: string[], fromPath: string, toPath: string): string[] {
  const from = paths.indexOf(fromPath);
  const to = paths.indexOf(toPath);
  if (from === -1 || to === -1 || from === to) return paths;
  const next = [...paths];
  next.splice(from, 1);
  next.splice(to, 0, fromPath);
  return next;
}

/**
 * Filter documents by query (path substring), then rank attached-first
 * (preserving attach order), unattached after (preserving the incoming list
 * order). Keeps the prompt order visible at the top while the rest stays
 * browsable.
 */
export function filterAndRank(
  docs: ContextDocument[],
  attachedPaths: string[],
  query: string,
): ContextDocument[] {
  const q = query.trim().toLowerCase();
  const matches = q ? docs.filter((d) => d.path.toLowerCase().includes(q)) : docs;
  const rank = new Map(attachedPaths.map((p, i) => [p, i]));
  const keyOf = (d: ContextDocument, i: number) =>
    rank.has(d.path) ? rank.get(d.path)! : attachedPaths.length + i;
  return matches
    .map((d, i) => ({ d, k: keyOf(d, i) }))
    .sort((a, b) => a.k - b.k)
    .map((x) => x.d);
}

/** Sum of `tokens` for every currently-attached document (live total shown in
    the tab header — a deterministic estimate, no model call). */
export function tokenTotal(docs: ContextDocument[], attachedPaths: string[]): number {
  const byPath = new Map(docs.map((d) => [d.path, d.tokens]));
  return attachedPaths.reduce((sum, p) => sum + (byPath.get(p) ?? 0), 0);
}
