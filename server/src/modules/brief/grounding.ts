import type { BriefRef, BriefFocusItem, BriefRisk, RiskBrief } from '@devdigest/shared';
import type { RepoIntel } from '../repo-intel/types.js';

/**
 * Brief grounding — the mandatory mechanical gate for RiskBrief refs.
 *
 * A BriefRef (in review_focus or risks[]) is kept ONLY if its `file` field
 * exists in the repo clone. Endpoint refs ground by the existence of their
 * containing file (there is no repo-wide endpoint list — see INSIGHTS.md).
 *
 * Fail CLOSED: if the grounding source is unavailable (clone not present or
 * readSampleFiles throws), ALL refs are dropped. No partial grounding.
 *
 * Deduplicate: after keep/drop, each list is deduped by ref key so the
 * client never renders the same ref twice (EC-12 requirement).
 */

/** Stable key for a BriefRef — used for deduplication. */
function refKey(ref: BriefRef): string {
  return `${ref.file}:${ref.line ?? ''}:${ref.endpoint ?? ''}`;
}

/**
 * True when the path is plain repo-relative and cannot escape the clone root.
 * The LLM output is untrusted: without this check a `../..`-style ref would be
 * probed on the host filesystem by readSampleFiles (which joins paths with no
 * traversal guard) and, if it resolved, persisted as "grounded" — violating
 * AC-8 (must exist INSIDE the repo clone).
 */
function isSafeRepoPath(file: string): boolean {
  if (!file || file.startsWith('/') || file.includes('\\')) return false;
  if (/^[a-zA-Z]:/.test(file)) return false; // windows drive prefix
  return file.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

export interface BriefGroundingResult {
  /** Grounded focus items — deduplicated, files confirmed present. */
  keptFocus: BriefFocusItem[];
  /** Grounded risks — deduplicated, files confirmed present. */
  keptRisks: BriefRisk[];
  /** Dropped refs with reasons (file absent or source unavailable). */
  dropped: { ref: BriefRef; reason: string }[];
}

/**
 * Ground a RiskBrief against the repo clone.
 *
 * @param brief  - The raw (ungrounded) brief from the LLM.
 * @param repoId - The DB repo id, passed to repoIntel.readSampleFiles.
 * @param repoIntel - The repo-intel facade; readSampleFiles returns [] when clone is absent.
 */
export async function groundBrief(
  brief: RiskBrief,
  repoId: string,
  repoIntel: RepoIntel,
): Promise<BriefGroundingResult> {
  const dropped: { ref: BriefRef; reason: string }[] = [];

  // Pre-pass: reject unsafe (absolute / traversal) paths before any FS probe.
  const UNSAFE_REASON = 'unsafe path (not repo-relative)';
  const safeFocus = brief.review_focus.filter((item) => {
    if (isSafeRepoPath(item.ref.file)) return true;
    dropped.push({ ref: item.ref, reason: UNSAFE_REASON });
    return false;
  });
  const safeRisks = brief.risks.filter((risk) => {
    if (isSafeRepoPath(risk.ref.file)) return true;
    dropped.push({ ref: risk.ref, reason: UNSAFE_REASON });
    return false;
  });

  // Collect every unique file path referenced across both lists.
  const allFiles = new Set<string>();
  for (const item of safeFocus) {
    allFiles.add(item.ref.file);
  }
  for (const risk of safeRisks) {
    allFiles.add(risk.ref.file);
  }

  // Resolve which files actually exist in the clone.
  // readSampleFiles returns [] when the repo isn't cloned (fail-closed path).
  let existingFiles: Set<string>;
  try {
    const resolved = await repoIntel.readSampleFiles(repoId, [...allFiles]);
    existingFiles = new Set(resolved.map((r) => r.path));
  } catch {
    // Source unavailable — fail closed: drop everything (unsafe refs keep
    // their more specific drop reason from the pre-pass).
    const allDropped: { ref: BriefRef; reason: string }[] = [
      ...dropped,
      ...safeFocus.map((item) => ({
        ref: item.ref,
        reason: 'grounding source unavailable',
      })),
      ...safeRisks.map((risk) => ({
        ref: risk.ref,
        reason: 'grounding source unavailable',
      })),
    ];
    return { keptFocus: [], keptRisks: [], dropped: allDropped };
  }

  // When the clone is absent, existingFiles is empty → all refs are dropped.

  // --- Ground focus items ---
  const keptFocusMap = new Map<string, BriefFocusItem>();
  for (const item of safeFocus) {
    const key = refKey(item.ref);
    if (keptFocusMap.has(key)) continue; // dedupe
    if (existingFiles.has(item.ref.file)) {
      keptFocusMap.set(key, item);
    } else {
      dropped.push({
        ref: item.ref,
        reason: `file '${item.ref.file}' not found in the repository clone`,
      });
    }
  }

  // --- Ground risks ---
  const keptRisksMap = new Map<string, BriefRisk>();
  for (const risk of safeRisks) {
    const key = refKey(risk.ref);
    if (keptRisksMap.has(key)) continue; // dedupe
    if (existingFiles.has(risk.ref.file)) {
      keptRisksMap.set(key, risk);
    } else {
      dropped.push({
        ref: risk.ref,
        reason: `file '${risk.ref.file}' not found in the repository clone`,
      });
    }
  }

  return {
    keptFocus: [...keptFocusMap.values()],
    keptRisks: [...keptRisksMap.values()],
    dropped,
  };
}
