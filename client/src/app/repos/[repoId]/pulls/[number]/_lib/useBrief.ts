/* hooks/useBrief.ts — React Query hooks for the Why+Risk Brief.
   useBrief fetches the stored brief record (or null when not yet computed,
   treating a 200 null body as empty state). useRecomputeBrief triggers
   recomputation via POST and invalidates the GET cache on success so the
   fresh record (with updated head_sha) is fetched.
   Query key: ["brief", prId] */
"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import type { GetBriefResponse, RecomputeBriefResponse } from "@devdigest/shared";

/**
 * GET /pulls/:id/brief → stored brief record or null (200+null = not computed yet).
 * Zero LLM calls on this path (AC-1, AC-23).
 */
export function useBrief(prId: string | null | undefined) {
  return useQuery({
    queryKey: ["brief", prId],
    queryFn: async () => {
      try {
        return await api.get<GetBriefResponse>(`/pulls/${prId}/brief`);
      } catch (e) {
        // Treat 404 as null (empty state) in case the backend uses 404 instead of 200+null.
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }
    },
    enabled: !!prId,
  });
}

/**
 * POST /pulls/:id/brief/recompute → triggers brief (re-)computation (one LLM call,
 * rate-limited server-side). On success, invalidates the GET cache so the fresh
 * stored record (with updated head_sha) is fetched — AC-25 stale check stays accurate.
 */
export function useRecomputeBrief(prId: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api.post<RecomputeBriefResponse>(`/pulls/${prId}/brief/recompute`),
    onSuccess: () => {
      // Invalidate rather than setQueryData: the stored record includes head_sha
      // which is only known server-side; a fresh GET returns the full record.
      qc.invalidateQueries({ queryKey: ["brief", prId] });
    },
  });
}
