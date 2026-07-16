/* Data + URL state (`?pr=`) for the Configure-run page. Keeps page.tsx / the
   view component pure JSX; step 1 (PR select) and step 2 (agent selection +
   per-agent/aggregate estimate) both live here. */
"use client";

import React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { PerAgentEstimate } from "@devdigest/shared";
import { usePulls } from "@/lib/hooks";
import { useActiveRepo } from "@/lib/repo-context";
import { useAgents } from "@/lib/hooks/agents";
import { useAgentEstimates, useRunReview } from "@/lib/hooks/reviews";
import { routes } from "@/lib/routes";

export interface AggregateEstimate {
  timeMs: number | null;
  costUsd: number | null;
  /** Selected agents with no history — excluded from the aggregate above. */
  excludedCount: number;
}

export function useConfigureRunPage() {
  const router = useRouter();
  const search = useSearchParams();
  const { repoId } = useActiveRepo();

  const { data: pulls } = usePulls(repoId);
  const { data: agents } = useAgents();
  const run = useRunReview();

  const prId = search.get("pr");
  const setPrId = (id: string | null) => {
    const sp = new URLSearchParams(search.toString());
    if (id) sp.set("pr", id);
    else sp.delete("pr");
    router.replace(`${routes.multiAgentReviewNew()}?${sp.toString()}`);
  };

  const [checked, setChecked] = React.useState<Set<string>>(new Set());

  const allAgents = React.useMemo(() => agents ?? [], [agents]);
  const agentIds = React.useMemo(() => allAgents.map((a) => a.id), [allAgents]);
  const { data: estimates } = useAgentEstimates(prId, agentIds);
  const estimateByAgent = React.useMemo(
    () => new Map<string, PerAgentEstimate>((estimates ?? []).map((e) => [e.agent_id, e])),
    [estimates],
  );

  const toggle = (id: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const selectAll = () => setChecked(new Set(agentIds));

  const selectedPr = React.useMemo(
    () => (pulls ?? []).find((p) => p.id === prId) ?? null,
    [pulls, prId],
  );

  // Aggregate = max(time) / sum(cost) over CHECKED agents that have history
  // (AC-14); agents with a null estimate are excluded and counted (AC-29).
  const aggregate: AggregateEstimate = React.useMemo(() => {
    const selected = [...checked]
      .map((id) => estimateByAgent.get(id))
      .filter((e): e is PerAgentEstimate => !!e);
    const withHistory = selected.filter((e) => e.sample_size > 0);
    const times = withHistory
      .map((e) => e.time_ms_avg)
      .filter((v): v is number => v !== null);
    const costs = withHistory
      .map((e) => e.cost_usd_avg)
      .filter((v): v is number => v !== null);
    return {
      timeMs: times.length ? Math.max(...times) : null,
      costUsd: costs.length ? costs.reduce((a, b) => a + b, 0) : null,
      excludedCount: selected.length - withHistory.length,
    };
  }, [checked, estimateByAgent]);

  const runChecked = async () => {
    if (!prId || checked.size === 0) return;
    const ids = [...checked];
    const res = await run.mutateAsync(
      ids.length === 1 ? { prId, agentId: ids[0] } : { prId, agentIds: ids },
    );
    if (res.multi_agent_run_id) {
      router.push(routes.multiAgentRun(res.multi_agent_run_id));
    } else if (repoId && selectedPr) {
      router.push(routes.pull(repoId, selectedPr.number));
    }
  };

  return {
    pulls: pulls ?? [],
    agents: allAgents,
    prId,
    setPrId,
    selectedPr,
    checked,
    toggle,
    selectAll,
    estimateByAgent,
    aggregate,
    runChecked,
    running: run.isPending,
  };
}
