/* EvalsTab — the agent's regression suite (SPEC-03 — Eval Pipeline). Mirrors
   the sibling tabs' shape (SkillsTab/ContextTab): a single "use client"
   TanStack-Query orchestrator, own hooks, no RSC data fetching.

   Layout: (1) case list — name · expectation badge · origin file:line; (2) a
   Run button + the just-completed run's metric tiles; (3) run history
   (derived by grouping the flat per-case history by `batch_id`); (4) a
   two-run compare picker rendered as an INLINE sub-panel below the history
   list (plan's default when the sub-panel-vs-inline choice was left TBD). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, EmptyState, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import type { EvalRun, Agent } from "@devdigest/shared";
import { useDeleteEvalCase, useEvalCases, useEvalHistory, useRunEval } from "@/lib/hooks/eval";
import { formatCost } from "@/lib/format-cost";
import { MetricTile } from "./_components/MetricTile";
import { CompareView } from "./_components/CompareView";
import { asExpectation, groupRunsByBatch, formatPct } from "./helpers";
import { s } from "./styles";

export function EvalsTab({ agent }: { agent: Agent }) {
  const t = useTranslations("agents");
  const cases = useEvalCases(agent.id);
  const history = useEvalHistory(agent.id);
  const runEval = useRunEval();
  const deleteCase = useDeleteEvalCase();
  const [lastRun, setLastRun] = React.useState<EvalRun | null>(null);
  // Up to two selected batch ids for the compare picker (AC-20).
  const [selected, setSelected] = React.useState<string[]>([]);

  const runGroups = React.useMemo(() => groupRunsByBatch(history.data ?? []), [history.data]);

  const toggleSelect = (batchId: string) => {
    setSelected((prev) => {
      if (prev.includes(batchId)) return prev.filter((id) => id !== batchId);
      if (prev.length >= 2) return [prev[1]!, batchId];
      return [...prev, batchId];
    });
  };

  const handleRun = () => {
    runEval.mutate(agent.id, { onSuccess: setLastRun });
  };

  if (cases.isError) return <ErrorState body={t("evals.title")} onRetry={() => cases.refetch()} />;
  if (cases.isLoading) {
    return (
      <div style={s.wrap}>
        <Skeleton height={56} />
        <Skeleton height={56} />
      </div>
    );
  }

  const allCases = cases.data ?? [];
  const [runA, runB] = selected;

  return (
    <div style={s.wrap}>
      {/* 1. Case list (AC-5, US-2) */}
      <section style={s.section}>
        <div style={s.header}>
          <h2 style={s.h2}>
            <Icon.FlaskConical size={15} /> {t("evals.title")}
          </h2>
          <span style={s.count}>{t("evals.caseCount", { count: allCases.length })}</span>
        </div>
        {allCases.length === 0 ? (
          <EmptyState icon="FlaskConical" title={t("evals.title")} body={t("evals.empty")} />
        ) : (
          <div style={s.caseList}>
            {allCases.map((c) => {
              const exp = asExpectation(c.expected_output);
              const pending = deleteCase.isPending && deleteCase.variables?.caseId === c.id;
              return (
                <div key={c.id} style={s.caseRow}>
                  <span style={s.caseName}>{c.name}</span>
                  {exp && <span style={s.badge(exp.type)}>{t(`evals.expectation.${exp.type}`)}</span>}
                  {exp && (
                    <span style={s.caseOrigin}>
                      {exp.file}:{exp.start_line}
                    </span>
                  )}
                  <button
                    onClick={() => {
                      if (window.confirm(t("evals.deleteCaseConfirm", { name: c.name }))) {
                        deleteCase.mutate({ agentId: agent.id, caseId: c.id });
                      }
                    }}
                    disabled={pending}
                    title={t("evals.deleteCase")}
                    aria-label={t("evals.deleteCase")}
                    style={s.deleteButton(pending)}
                  >
                    <Icon.Trash size={14} style={pending ? { animation: "ddspin 1s linear infinite" } : undefined} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. Run + the just-completed run's metrics (AC-6..9, US-3, US-4) */}
      <section style={s.section}>
        <div style={s.runRow}>
          <Button
            kind="primary"
            size="sm"
            icon="Play"
            loading={runEval.isPending}
            disabled={allCases.length === 0}
            onClick={handleRun}
          >
            {t("evals.run")}
          </Button>
          {runEval.isError && <span style={s.hint}>{(runEval.error as Error).message}</span>}
        </div>
        {lastRun && (
          <div style={s.tiles}>
            <MetricTile label={t("evals.metrics.recall")} value={formatPct(lastRun.recall)} />
            <MetricTile label={t("evals.metrics.precision")} value={formatPct(lastRun.precision)} />
            <MetricTile label={t("evals.metrics.citation")} value={formatPct(lastRun.citation_accuracy)} />
            <MetricTile
              label={t("evals.metrics.passTotal")}
              value={`${lastRun.traces_passed}/${lastRun.traces_total}`}
            />
            <MetricTile label={t("evals.metrics.cost")} value={formatCost(lastRun.cost_usd)} />
          </div>
        )}
      </section>

      {/* 3. Run history (AC-19, US-5) + compare picker (AC-20, US-6, US-7) */}
      <section style={s.section}>
        <h2 style={s.h2}>
          <Icon.History size={15} /> {t("evals.history")}
        </h2>
        {history.isLoading ? (
          <Skeleton height={40} />
        ) : runGroups.length === 0 ? (
          <p style={s.hint}>{t("evals.noRuns")}</p>
        ) : (
          <>
            <p style={s.hint}>{t("evals.compareHint")}</p>
            <div style={s.historyList}>
              {runGroups.map((g) => (
                <div
                  key={g.batchId}
                  role="button"
                  tabIndex={0}
                  style={s.historyRow(selected.includes(g.batchId))}
                  onClick={() => toggleSelect(g.batchId)}
                  onKeyDown={(e) => e.key === "Enter" && toggleSelect(g.batchId)}
                >
                  <span style={s.historyWhen}>{new Date(g.ranAt).toLocaleString()}</span>
                  <span style={s.historyCounts}>
                    {t("evals.passTotal", { passed: g.passed, total: g.total })}
                  </span>
                  {g.errored > 0 && (
                    <span style={s.historyCounts}>{t("evals.erroredCount", { count: g.errored })}</span>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {runA && runB && (
        <section style={s.section}>
          <h2 style={s.h2}>{t("evals.compare")}</h2>
          <CompareView agentId={agent.id} runA={runA} runB={runB} />
        </section>
      )}
    </div>
  );
}
