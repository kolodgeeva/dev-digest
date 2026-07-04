import type { BriefRef } from "@devdigest/shared";
import { githubBlobUrl } from "@/lib/github-urls";

/**
 * Build a safe href from a grounded BriefRef (AC-22).
 * Uses a GitHub blob URL when repoFullName + headSha are available.
 * Falls back to a repo-relative fragment. Rejects javascript:/external URLs
 * as defence-in-depth even though grounding already verified the file.
 */
export function buildRefHref(
  ref: BriefRef,
  repoFullName: string | null | undefined,
  headSha: string | null | undefined,
): string {
  const file = ref.file;
  if (/^(https?:|javascript:|data:|\/\/)/i.test(file)) return "#";
  if (repoFullName && headSha) {
    return githubBlobUrl(repoFullName, headSha, file, ref.line ?? undefined);
  }
  const encoded = file.split("/").map(encodeURIComponent).join("/");
  return ref.line != null ? `#ref-${encoded}-L${ref.line}` : `#ref-${encoded}`;
}

/** Human-readable label for a BriefRef: "src/foo.ts:42" or "POST /api/x". */
export function refLabel(ref: BriefRef): string {
  if (ref.endpoint) return ref.endpoint;
  return ref.line != null ? `${ref.file}:${ref.line}` : ref.file;
}
