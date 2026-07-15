/* hooks/ci.ts — React Query hooks for Export to CI (SPEC-04): the agent
   editor's CI tab + Export Wizard, and the workspace `/ci-runs` page. Mirrors
   hooks/agents.ts / hooks/eval.ts: thin `api.*` calls + query invalidation,
   no business logic here (workflow/manifest generation is server-side). */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { CiExport, CiExportInputBody, CiInstallation, CiRun } from "@devdigest/shared";

/** `GET /agents/:id/ci` response — this agent's installations + run history (AC-29). */
export interface AgentCi {
  installations: CiInstallation[];
  runs: CiRun[];
}

/** Generate (and optionally install) the CI bundle for an agent (AC-1..AC-22). */
export function useExportCi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ agentId, input }: { agentId: string; input: CiExportInputBody }) =>
      api.post<CiExport>(`/agents/${agentId}/export-ci`, input),
    onSuccess: (_d, { agentId }) => qc.invalidateQueries({ queryKey: ["agent-ci", agentId] }),
  });
}

/** This agent's CI installations + run history (CI tab, AC-29). */
export function useAgentCi(agentId: string | null | undefined) {
  return useQuery({
    queryKey: ["agent-ci", agentId],
    queryFn: () => api.get<AgentCi>(`/agents/${agentId}/ci`),
    enabled: !!agentId,
  });
}

/** Workspace-wide ingested CI runs (CI Runs page, AC-28/30). */
export function useCiRuns(agentId?: string | null) {
  return useQuery({
    queryKey: ["ci-runs", agentId ?? null],
    queryFn: () => api.get<CiRun[]>(agentId ? `/ci/runs?agent_id=${agentId}` : "/ci/runs"),
  });
}

/**
 * Manual "Refresh" (AC-30a) — the ONLY ingest trigger. Polls GitHub for newly
 * completed runs on every installation (or just `agentId`'s) and ingests
 * them. Never called automatically/on an interval.
 */
export function useRefreshCi() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (agentId?: string) =>
      api.post<{ runs: CiRun[] }>("/ci/refresh", agentId ? { agent_id: agentId } : {}),
    onSuccess: (_d, agentId) => {
      qc.invalidateQueries({ queryKey: ["ci-runs"] });
      if (agentId) qc.invalidateQueries({ queryKey: ["agent-ci", agentId] });
    },
  });
}
