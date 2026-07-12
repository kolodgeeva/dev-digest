/* hooks/eval.ts — React Query hooks for the eval pipeline (SPEC-03): the Agent
   Editor's Evals tab, the SkillEditor's Evals tab, the FindingCard "→ eval
   case" action, the `EvalCaseModal`, and the workspace `/eval` dashboard +
   `/eval/[agentId]` detail pages. Mirrors hooks/agents.ts / hooks/reviews.ts:
   thin `api.*` calls + query invalidation, no business logic here.

   Owner-generalized (SPEC-03 AC-31): every case/run endpoint is mounted under
   either `/agents/:id/...` or `/skills/:id/...` — `EvalOwner` picks the base
   path so the Agent Editor and SkillEditor Evals tabs share one hook set. */
"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type {
  EvalCase,
  EvalCaseEditInput,
  EvalCaseInput,
  EvalDashboard,
  EvalDashboardSummary,
  EvalOwnerKind,
  EvalRun,
  EvalRunCompare,
  EvalRunRecord,
  EvalRunResult,
} from "@devdigest/shared";

/** Identifies the owner of an eval set: a reviewer agent or a skill (AC-31). */
export interface EvalOwner {
  kind: EvalOwnerKind;
  id: string;
}

function ownerBase(owner: EvalOwner): string {
  return owner.kind === "skill" ? `/skills/${owner.id}` : `/agents/${owner.id}`;
}

/** The owner's eval set (AC-5, AC-31). */
export function useEvalCases(owner: EvalOwner | null | undefined) {
  return useQuery({
    queryKey: ["eval-cases", owner?.kind, owner?.id],
    queryFn: () => api.get<EvalCase[]>(`${ownerBase(owner!)}/eval-cases`),
    enabled: !!owner?.id,
  });
}

/** Promote a finding to an eval case (AC-1/2/3/4a) — used by `FindingCard`'s
 *  "→ eval case" action (via `EvalCaseModal`) and by "New eval case" flows
 *  that start from an existing finding. Accepts the legacy `{ agentId }` shape
 *  (still used by `FindingsPanel`) alongside the generalized `{ owner }`. */
export function useCreateEvalCase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (vars: { findingId: string } & ({ agentId: string } | { owner: EvalOwner })) => {
      const owner: EvalOwner = "owner" in vars ? vars.owner : { kind: "agent", id: vars.agentId };
      return api.post<EvalCase>(`${ownerBase(owner)}/eval-cases`, { finding_id: vars.findingId });
    },
    onSuccess: (_d, vars) => {
      const owner: EvalOwner = "owner" in vars ? vars.owner : { kind: "agent", id: vars.agentId };
      qc.invalidateQueries({ queryKey: ["eval-cases", owner.kind, owner.id] });
    },
  });
}

/** Hand-authored "New eval case" — no origin finding (AC-28/EC-15). */
export function useCreateEvalCaseManual() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      owner,
      input,
    }: {
      owner: EvalOwner;
      input: Omit<EvalCaseInput, "owner_kind" | "owner_id">;
    }) =>
      api.post<EvalCase>(`${ownerBase(owner)}/eval-cases`, {
        owner_kind: owner.kind,
        owner_id: owner.id,
        ...input,
      }),
    onSuccess: (_d, { owner }) => qc.invalidateQueries({ queryKey: ["eval-cases", owner.kind, owner.id] }),
  });
}

/** Edit a case's name/expected_output/notes — the frozen input is untouched
 *  (AC-25/26); prior run history is retained (AC-27). */
export function useEditEvalCase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      owner,
      caseId,
      input,
    }: {
      owner: EvalOwner;
      caseId: string;
      input: EvalCaseEditInput;
    }) => api.put<EvalCase>(`${ownerBase(owner)}/eval-cases/${caseId}`, input),
    onSuccess: (_d, { owner }) => qc.invalidateQueries({ queryKey: ["eval-cases", owner.kind, owner.id] }),
  });
}

/** Remove a case from the owner's eval set (its run history goes with it). */
export function useDeleteEvalCase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ owner, caseId }: { owner: EvalOwner; caseId: string }) =>
      api.del<{ ok: boolean }>(`${ownerBase(owner)}/eval-cases/${caseId}`),
    onSuccess: (_d, { owner }) => {
      qc.invalidateQueries({ queryKey: ["eval-cases", owner.kind, owner.id] });
      qc.invalidateQueries({ queryKey: ["eval-history", owner.kind, owner.id] });
    },
  });
}

/** Run the owner (agent or skill) against its whole eval set (AC-6..9, AC-32). */
export function useRunEval() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (owner: EvalOwner) => api.post<EvalRun>(`${ownerBase(owner)}/eval-runs`),
    onSuccess: (_d, owner) => {
      qc.invalidateQueries({ queryKey: ["eval-history", owner.kind, owner.id] });
      qc.invalidateQueries({ queryKey: ["eval-dashboard", owner.kind, owner.id] });
    },
  });
}

/** Run a single case (per-case Run / modal Run case / Run on save — AC-29/30). */
export function useRunSingleCaseEval() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ owner, caseId }: { owner: EvalOwner; caseId: string }) =>
      api.post<EvalRunResult>(`${ownerBase(owner)}/eval-cases/${caseId}/eval-run`),
    onSuccess: (_d, { owner }) => {
      qc.invalidateQueries({ queryKey: ["eval-history", owner.kind, owner.id] });
      qc.invalidateQueries({ queryKey: ["eval-dashboard", owner.kind, owner.id] });
    },
  });
}

/** Chronological per-case run history for the owner's set (AC-19). */
export function useEvalHistory(owner: EvalOwner | null | undefined) {
  return useQuery({
    queryKey: ["eval-history", owner?.kind, owner?.id],
    queryFn: () => api.get<EvalRunRecord[]>(`${ownerBase(owner!)}/eval-runs`),
    enabled: !!owner?.id,
  });
}

/** Side-by-side comparison of two runs, labelled by `agent_version_id` (AC-20). */
export function useCompareEval(
  owner: EvalOwner | null | undefined,
  runA: string | null | undefined,
  runB: string | null | undefined,
) {
  return useQuery({
    queryKey: ["eval-compare", owner?.kind, owner?.id, runA, runB],
    queryFn: () =>
      api.get<EvalRunCompare>(`${ownerBase(owner!)}/eval-runs/compare?a=${runA}&b=${runB}`),
    enabled: !!owner?.id && !!runA && !!runB,
  });
}

/** Per-agent dashboard: current metrics + delta + trend + recent runs (AC-37/38). */
export function useAgentEvalDashboard(agentId: string | null | undefined) {
  return useQuery({
    queryKey: ["eval-dashboard", "agent", agentId],
    queryFn: () => api.get<EvalDashboard>(`/agents/${agentId}/eval-dashboard`),
    enabled: !!agentId,
  });
}

/** Per-skill dashboard (mirrors the agent one — AC-33's metric tiles). */
export function useSkillEvalDashboard(skillId: string | null | undefined) {
  return useQuery({
    queryKey: ["eval-dashboard", "skill", skillId],
    queryFn: () => api.get<EvalDashboard>(`/skills/${skillId}/eval-dashboard`),
    enabled: !!skillId,
  });
}

/** Cross-agent dashboard summary for the workspace-level `/eval` route (AC-36/38). */
export function useEvalDashboard() {
  return useQuery({
    queryKey: ["eval-dashboard", "workspace"],
    queryFn: () => api.get<EvalDashboardSummary>("/eval/dashboard"),
  });
}
