import type { ContextDocument } from "@devdigest/shared";

/** Filter documents by query (path substring), attached-first, preserving
    the incoming list order within each group. */
export function filterAndRank(
  docs: ContextDocument[],
  attachedPaths: string[],
  query: string,
): ContextDocument[] {
  const q = query.trim().toLowerCase();
  const matches = q ? docs.filter((d) => d.path.toLowerCase().includes(q)) : docs;
  const attached = new Set(attachedPaths);
  return [...matches].sort((a, b) => Number(attached.has(b.path)) - Number(attached.has(a.path)));
}

/** Sum of `tokens` for every currently-attached document. */
export function tokenTotal(docs: ContextDocument[], attachedPaths: string[]): number {
  const byPath = new Map(docs.map((d) => [d.path, d.tokens]));
  return attachedPaths.reduce((sum, p) => sum + (byPath.get(p) ?? 0), 0);
}
