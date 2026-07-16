/* AgentTabDetail — Tabs+detail mode (mockup #5): one tab per agent (name +
   score badge via the vendored Tabs component); the selected tab shows that
   agent's findings in the existing expanded FindingCard (confidence %,
   category tag, rationale, "SUGGESTED FIX", action row). Accept / Dismiss /
   Reply / Turn into eval case are ALL real actions (T17); Learn is FindingCard's
   own built-in disabled stub (no Memory write). */
"use client";

import { useTranslations } from "next-intl";
import { Tabs, EmptyState, type TabDef } from "@devdigest/ui";
import type { FindingRecord, MultiAgentMember } from "@devdigest/shared";
import { FindingCard } from "@/components/FindingCard";
import { useFindingAction } from "@/lib/hooks/reviews";
import { useCreateEvalCase } from "@/lib/hooks/eval";
import { formatDuration } from "@/lib/format-duration";
import { formatCost } from "@/lib/format-cost";
import { s } from "./styles";

export function AgentTabDetail({
  members,
  activeRunId,
  onSetActive,
  findingsByRun,
  prId,
  onViewTrace,
}: {
  members: MultiAgentMember[];
  activeRunId: string | null;
  onSetActive: (runId: string) => void;
  findingsByRun: Map<string, FindingRecord[]>;
  prId: string | null;
  onViewTrace: (runId: string) => void;
}) {
  const t = useTranslations("multiAgentReview");
  const action = useFindingAction();
  const createEvalCase = useCreateEvalCase();

  const tabs: TabDef[] = members.map((m) => ({
    key: m.run_id,
    label: m.agent_name,
    count: m.score ?? undefined,
  }));

  const active = members.find((m) => m.run_id === activeRunId) ?? members[0];
  const findings = active ? (findingsByRun.get(active.run_id) ?? []) : [];

  return (
    <div>
      <Tabs tabs={tabs} value={active?.run_id ?? ""} onChange={onSetActive} pad="0" />
      {active && (
        <div style={s.toolbar}>
          <span style={s.meta}>
            {formatDuration(active.duration_ms)} · {formatCost(active.cost_usd)}
          </span>
          <button type="button" style={s.traceLink} onClick={() => onViewTrace(active.run_id)}>
            {t("results.viewTrace")}
          </button>
        </div>
      )}
      <div style={s.body}>
        {!active ? null : findings.length === 0 ? (
          <EmptyState icon="Filter" title={t("results.noFindings")} />
        ) : (
          findings.map((f, i) => (
            <FindingCard
              key={f.id}
              f={f}
              defaultExpanded={i === 0}
              pending={action.isPending}
              onAction={(act, reply) => {
                if (prId) action.mutate({ findingId: f.id, action: act, prId, reply });
              }}
              onCreateEvalCase={
                active.agent_id ? () => createEvalCase.mutate({ agentId: active.agent_id, findingId: f.id }) : undefined
              }
              evalCasePending={createEvalCase.isPending && createEvalCase.variables?.findingId === f.id}
              agentId={active.agent_id}
              agentName={active.agent_name}
            />
          ))
        )}
      </div>
    </div>
  );
}
