/* hooks/context-docs.ts — React Query hooks for the Project Context Folder
   feature (SPEC-01): lists the active repo's discovered markdown documents
   (path + folderType + tokens + usedByAgents) and previews one document's
   on-disk content. Attaching documents to an agent/skill is done via the
   dedicated hooks in hooks/agents.ts and hooks/skills.ts (mirrors the
   agent<->skill link pattern). */
"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { ContextDocument } from "@devdigest/shared";

/** Discovered `.md` documents under the repo's configured specs/docs/insights
    roots. No-ops until a repo is selected. */
export function useContextDocs(repoId: string | null | undefined) {
  return useQuery({
    queryKey: ["context-docs", repoId],
    queryFn: () => api.get<ContextDocument[]>(`/repos/${repoId}/context-docs`),
    enabled: !!repoId,
  });
}

/** On-disk content of one document, read-only (never edited from this UI).
    The server returns `{ path, content }` (or 404s when there's no clone / the
    path is unreadable); we unwrap to the raw text for the preview modal. */
export function useContextDocPreview(repoId: string | null | undefined, path: string | null) {
  return useQuery({
    queryKey: ["context-doc-preview", repoId, path],
    queryFn: async () => {
      const res = await api.get<{ path: string; content: string }>(
        `/repos/${repoId}/context-docs/preview?path=${encodeURIComponent(path!)}`,
      );
      return res.content;
    },
    enabled: !!repoId && !!path,
  });
}
