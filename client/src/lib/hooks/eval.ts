/* hooks/eval.ts — React Query hooks for the Agent Editor's Evals tab + the
   FindingCard "→ eval case" action (SPEC-03 — Eval Pipeline). Mirrors
   hooks/agents.ts / hooks/reviews.ts: thin `api.*` calls + query invalidation,
   no business logic here. */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { EvalCase, EvalRun, EvalRunCompare, EvalRunRecord } from "@devdigest/shared";

/** The agent's eval set (AC-5). */
export function useEvalCases(agentId: string | null | undefined) {
  return useQuery({
    queryKey: ["eval-cases", agentId],
    queryFn: () => api.get<EvalCase[]>(`/agents/${agentId}/eval-cases`),
    enabled: !!agentId,
  });
}

/** Promote a finding to an eval case (AC-1/2/3/4a) — used by `FindingCard`'s
 *  "→ eval case" action and by the Evals tab (not exposed there yet). */
export function useCreateEvalCase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, findingId }: { agentId: string; findingId: string }) =>
      api.post<EvalCase>(`/agents/${agentId}/eval-cases`, { finding_id: findingId }),
    onSuccess: (_d, { agentId }) => qc.invalidateQueries({ queryKey: ["eval-cases", agentId] }),
  });
}

/** Remove a case from the agent's eval set (its run history goes with it). */
export function useDeleteEvalCase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, caseId }: { agentId: string; caseId: string }) =>
      api.del<{ ok: boolean }>(`/agents/${agentId}/eval-cases/${caseId}`),
    onSuccess: (_d, { agentId }) => {
      qc.invalidateQueries({ queryKey: ["eval-cases", agentId] });
      qc.invalidateQueries({ queryKey: ["eval-history", agentId] });
    },
  });
}

/** Run the agent against its whole eval set (AC-6..9). */
export function useRunEval() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (agentId: string) => api.post<EvalRun>(`/agents/${agentId}/eval-runs`),
    onSuccess: (_d, agentId) => qc.invalidateQueries({ queryKey: ["eval-history", agentId] }),
  });
}

/** Chronological per-case run history for the agent's set (AC-19). */
export function useEvalHistory(agentId: string | null | undefined) {
  return useQuery({
    queryKey: ["eval-history", agentId],
    queryFn: () => api.get<EvalRunRecord[]>(`/agents/${agentId}/eval-runs`),
    enabled: !!agentId,
  });
}

/** Side-by-side comparison of two runs, labelled by `agent_version_id` (AC-20). */
export function useCompareEval(
  agentId: string | null | undefined,
  runA: string | null | undefined,
  runB: string | null | undefined,
) {
  return useQuery({
    queryKey: ["eval-compare", agentId, runA, runB],
    queryFn: () =>
      api.get<EvalRunCompare>(`/agents/${agentId}/eval-runs/compare?a=${runA}&b=${runB}`),
    enabled: !!agentId && !!runA && !!runB,
  });
}
