/* FindingsPanel — hide-low-confidence + j/k navigation + FindingCard list,
   wiring the accept/dismiss action hook (A2). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Toggle, EmptyState } from "@devdigest/ui";
import type { FindingRecord } from "@devdigest/shared";
import { FindingCard } from "../FindingCard";
import { useFindingAction } from "../../../../../../../lib/hooks/reviews";
import { useCreateEvalCase } from "../../../../../../../lib/hooks/eval";
import { KEY_TO_ACTION } from "./constants";
import { visibleFindings } from "./helpers";
import { s } from "./styles";

export function FindingsPanel({
  findings,
  prId,
  agentId = null,
  agentName = null,
  repoFullName,
  headSha,
  focusFindingId = null,
}: {
  findings: FindingRecord[];
  prId: string;
  /** The agent whose review produced these findings — the eval case's owner
   *  (SPEC-03 decision: owner = the review's agent, not derived per-finding).
   *  Null for a seed/older review with no agent attached: "→ eval case" is
   *  hidden for those findings (no owning agent to create the case under). */
  agentId?: string | null;
  /** Display-only subtitle for `EvalCaseModal` (SPEC-03 AC-21) — the same
   *  review's `agent_name`, threaded alongside `agentId`. */
  agentName?: string | null;
  repoFullName?: string | null;
  headSha?: string | null;
  /** Deep-linked finding (?finding) → expand + scroll + highlight this card. */
  focusFindingId?: string | null;
}) {
  const t = useTranslations("prReview");
  const action = useFindingAction();
  const createEvalCase = useCreateEvalCase();
  const [hideLow, setHideLow] = React.useState(false);
  const [focusIdx, setFocusIdx] = React.useState(0);
  // Finding ids that successfully became an eval case this session — drives
  // the "→ eval case" action's success tick (AC-21). A finding already backed
  // by a case (dedupe returns 200, not a fresh 201) still counts as success.
  const [evalCasedIds, setEvalCasedIds] = React.useState<Set<string>>(new Set());

  const shown = React.useMemo(() => visibleFindings(findings, hideLow), [findings, hideLow]);

  // j/k navigation + a/d shortcuts on the focused finding (keyboard).
  React.useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "j") setFocusIdx((i) => Math.min(i + 1, shown.length - 1));
      else if (e.key === "k") setFocusIdx((i) => Math.max(i - 1, 0));
      else if (KEY_TO_ACTION[e.key] && shown[focusIdx]) {
        action.mutate({ findingId: shown[focusIdx]!.id, action: KEY_TO_ACTION[e.key]!, prId });
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [shown, focusIdx, action, prId]);

  return (
    <div>
      <div style={s.toolbar}>
        <div style={s.toggleGroup}>
          {t("panel.hideLowConfidence")}
          <Toggle on={hideLow} onChange={setHideLow} size={16} />
        </div>
      </div>

      <div style={s.list}>
        {shown.length === 0 ? (
          <EmptyState icon="Filter" title={t("panel.noMatchTitle")} body={t("panel.noMatchBody")} />
        ) : (
          shown.map((f, i) => (
            <FindingCard
              key={f.id}
              f={f}
              focused={i === focusIdx || f.id === focusFindingId}
              autoFocus={f.id === focusFindingId}
              defaultExpanded={i === 0}
              pending={action.isPending}
              repoFullName={repoFullName}
              headSha={headSha}
              onAction={(act) => action.mutate({ findingId: f.id, action: act, prId })}
              onCreateEvalCase={
                agentId
                  ? () =>
                      createEvalCase.mutate(
                        { agentId, findingId: f.id },
                        { onSuccess: () => setEvalCasedIds((prev) => new Set(prev).add(f.id)) },
                      )
                  : undefined
              }
              evalCasePending={createEvalCase.isPending && createEvalCase.variables?.findingId === f.id}
              evalCaseDone={evalCasedIds.has(f.id)}
              agentId={agentId}
              agentName={agentName ?? undefined}
            />
          ))
        )}
      </div>
    </div>
  );
}
