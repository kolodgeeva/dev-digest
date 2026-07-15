/* Data + URL state for the /multi-agent-review/[runId] results page.
   View mode (?view=columns|tabs), active tab (?agent=<run_id>), and the
   trace-drawer's open run (?trace=<run_id>) all live in the URL, matching the
   PR page's `setParam` pattern (survives reload/back-forward/sharing). */
"use client";

import React from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import type { FindingRecord } from "@devdigest/shared";
import { useMultiAgentRun, useCancelAllRuns, usePrReviews } from "@/lib/hooks/reviews";
import { usePullDetail } from "@/lib/hooks";
import { routes } from "@/lib/routes";

export type ViewMode = "columns" | "tabs";

export function useMultiAgentResultsPage() {
  const params = useParams<{ runId: string }>();
  const runId = params.runId;
  const router = useRouter();
  const search = useSearchParams();

  const { data: run, isLoading, isError, refetch } = useMultiAgentRun(runId);
  const cancelAll = useCancelAllRuns();
  const { data: reviews } = usePrReviews(run?.pr_id);
  const { data: pull } = usePullDetail(run?.pr_id);

  const setParam = React.useCallback(
    (key: string, val: string | null) => {
      const sp = new URLSearchParams(search.toString());
      if (val) sp.set(key, val);
      else sp.delete(key);
      const qs = sp.toString();
      router.replace(`${routes.multiAgentRun(runId)}${qs ? `?${qs}` : ""}`);
    },
    [search, router, runId],
  );

  // Per-member findings, keyed by run_id (a member's own agent_runs.id) —
  // reuses the existing PR-wide reviews read (no new endpoint).
  const findingsByRun = React.useMemo(() => {
    const map = new Map<string, FindingRecord[]>();
    for (const r of reviews ?? []) {
      if (r.run_id) map.set(r.run_id, r.findings);
    }
    return map;
  }, [reviews]);

  const view: ViewMode = search.get("view") === "tabs" ? "tabs" : "columns";
  const setView = (v: ViewMode) => setParam("view", v === "columns" ? null : v);

  const members = run?.agents ?? [];
  const activeTabRunId = search.get("agent") ?? members[0]?.run_id ?? null;
  const setActiveTab = (memberRunId: string) => setParam("agent", memberRunId);

  const traceRunId = search.get("trace");
  const setTraceRunId = (id: string | null) => setParam("trace", id);

  const anyRunning = members.some((a) => a.status === "running");
  const traceMember = members.find((a) => a.run_id === traceRunId) ?? null;

  return {
    runId,
    run,
    pull,
    isLoading,
    isError,
    refetch,
    findingsByRun,
    view,
    setView,
    members,
    activeTabRunId,
    setActiveTab,
    traceRunId,
    traceMember,
    setTraceRunId,
    anyRunning,
    cancelAll: () => cancelAll.mutate(runId),
    cancelling: cancelAll.isPending,
  };
}
