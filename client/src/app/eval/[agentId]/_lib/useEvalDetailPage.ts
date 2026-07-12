/* Data + URL-independent state for the agent eval detail route (SPEC-03
   AC-37). Keeps `page.tsx`/the view thin: owns the dashboard query, the
   run-select state for the Compare-runs modal, the breadcrumb, and the
   derived runs-table rows. */
"use client";

import React from "react";
import { useParams } from "next/navigation";
import { useAgent } from "@/lib/hooks/agents";
import { useAgentEvalDashboard } from "@/lib/hooks/eval";
import { useDocumentTitle } from "@/lib/hooks/use-document-title";
import { routes } from "@/lib/routes";
import { buildRunRows } from "./helpers";

export function useEvalDetailPage() {
  const params = useParams<{ agentId: string }>();
  const agentId = params.agentId;

  const { data: agent } = useAgent(agentId);
  const dashboard = useAgentEvalDashboard(agentId);
  useDocumentTitle(agent ? `${agent.name} · Eval` : null);

  const [selected, setSelected] = React.useState<string[]>([]);
  const toggleSelect = (batchId: string) => {
    setSelected((prev) => {
      if (prev.includes(batchId)) return prev.filter((id) => id !== batchId);
      if (prev.length >= 2) return [prev[1]!, batchId];
      return [...prev, batchId];
    });
  };

  const rows = React.useMemo(
    () => buildRunRows(dashboard.data?.recent_runs ?? [], dashboard.data?.trend ?? []),
    [dashboard.data],
  );

  const crumb = [
    { label: "Skills Lab" },
    { label: "Eval Dashboard", href: routes.eval() },
    { label: agent?.name ?? "Agent" },
  ];

  return { agentId, agent, dashboard, rows, selected, toggleSelect, crumb };
}
