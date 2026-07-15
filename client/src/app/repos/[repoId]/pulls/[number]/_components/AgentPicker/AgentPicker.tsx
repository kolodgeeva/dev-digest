/* AgentPicker — replaces RunReviewDropdown (SPEC-04, mockup #1).
   "Pick agents to run" panel: one checkbox per agent (+ a per-agent time hint
   derived from history, or "—" with none), a primary "Run multi-agent review
   (N)" button, and a muted "Configure agents…" link to /multi-agent-review.
   Checking 2+ agents and running starts a real multi-agent run (routes to the
   results page); exactly 1 checked agent keeps the existing single-agent path. */
"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button, Checkbox } from "@devdigest/ui";
import { useAgents } from "@/lib/hooks/agents";
import { useAgentEstimates, useRunReview } from "@/lib/hooks/reviews";
import { formatDuration } from "@/lib/format-duration";
import { routes } from "@/lib/routes";
import { s } from "./styles";

export function AgentPicker({
  prId,
  size = "sm",
  kind = "primary",
  warnMerged = false,
  onRunStart,
  onRunsStarted,
  onRunSettled,
}: {
  prId: string;
  size?: "sm" | "md" | "lg";
  kind?: "primary" | "secondary";
  /** PR is already merged/closed — dim the trigger and warn, but still allow. */
  warnMerged?: boolean;
  /** Fired the moment a run is kicked off (before it completes). */
  onRunStart?: () => void;
  onRunsStarted?: (runIds: string[]) => void;
  /** Fired when the run request settles (success or error). */
  onRunSettled?: () => void;
}) {
  const t = useTranslations("prReview");
  const router = useRouter();
  const { data: agents } = useAgents();
  const all = React.useMemo(() => agents ?? [], [agents]);
  const run = useRunReview();

  const [open, setOpen] = React.useState(false);
  const [checked, setChecked] = React.useState<Set<string>>(new Set());
  const ref = React.useRef<HTMLDivElement>(null);

  const agentIds = React.useMemo(() => all.map((a) => a.id), [all]);
  const { data: estimates } = useAgentEstimates(open ? prId : null, agentIds);
  const estimateByAgent = React.useMemo(
    () => new Map((estimates ?? []).map((e) => [e.agent_id, e])),
    [estimates],
  );

  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const toggle = (id: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const runChecked = async () => {
    const ids = [...checked];
    if (ids.length === 0) return;
    onRunStart?.();
    setOpen(false);
    try {
      const res = await run.mutateAsync(
        ids.length === 1 ? { prId, agentId: ids[0] } : { prId, agentIds: ids },
      );
      onRunsStarted?.(res.runs.map((r) => r.run_id));
      if (res.multi_agent_run_id) router.push(routes.multiAgentRun(res.multi_agent_run_id));
    } finally {
      onRunSettled?.();
    }
  };

  return (
    <div ref={ref} style={{ position: "relative", display: "inline-block" }}>
      <span
        title={warnMerged ? t("runReview.mergedTooltip") : undefined}
        style={warnMerged ? { opacity: 0.6 } : undefined}
      >
        <Button
          kind={kind}
          size={size}
          iconRight="ChevronDown"
          icon="Sparkles"
          loading={run.isPending}
          onClick={() => setOpen((o) => !o)}
        >
          {run.isPending ? t("runReview.running") : t("agentPicker.trigger")}
        </Button>
      </span>
      {open && (
        <div style={s.panel}>
          {warnMerged && <div style={s.mergedWarning}>{t("runReview.mergedWarning")}</div>}
          <div style={s.title}>{t("agentPicker.title")}</div>
          {all.length === 0 ? (
            <div style={s.emptyNote}>{t("agentPicker.noAgents")}</div>
          ) : (
            <div style={s.list}>
              {all.map((a) => {
                const est = estimateByAgent.get(a.id);
                const hint = formatDuration(est?.time_ms_avg ?? null);
                return (
                  <div key={a.id} style={s.row}>
                    <Checkbox checked={checked.has(a.id)} onChange={() => toggle(a.id)} label={a.name} />
                    <span style={s.hint}>{hint}</span>
                  </div>
                );
              })}
            </div>
          )}
          <Button kind="primary" size="sm" disabled={checked.size === 0} onClick={runChecked} loading={run.isPending}>
            {t("agentPicker.run", { count: checked.size })}
          </Button>
          <button
            type="button"
            style={s.configureLink}
            onClick={() => router.push(routes.multiAgentReviewNew())}
          >
            {t("runReview.configureAgents")}
          </button>
        </div>
      )}
    </div>
  );
}
