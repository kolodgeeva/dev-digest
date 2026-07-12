/* EvalDetailView — the `/eval/[agentId]` route (SPEC-03 AC-37, US-16, design
   `06-target-agent-eval-detail-page.png`): metric cards with deltas vs. the
   prior run, a metric-trend line chart, and a runs table with row-select
   checkboxes; selecting exactly two rows opens the Compare-runs modal
   (per-metric deltas + cost ONLY — no prompt diff / Promote, firm Non-goal).
   Client component: pulls the `@devdigest/ui` chart barrel (LineChart). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { Button, Checkbox, EmptyState, ErrorState, Icon, LineChart, MetricCard, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { useRunEval } from "@/lib/hooks/eval";
import { formatCost } from "@/lib/format-cost";
import { formatPct } from "../../../_lib/helpers";
import { useEvalDetailPage } from "../../_lib/useEvalDetailPage";
import { CompareRunsModal } from "./_components/CompareRunsModal";
import { s } from "./styles";

export function EvalDetailView() {
  const t = useTranslations("eval.dashboard");
  const { agentId, agent, dashboard, rows, selected, toggleSelect, crumb } = useEvalDetailPage();
  const runEval = useRunEval();
  const [compareOpen, setCompareOpen] = React.useState(false);

  if (dashboard.isError) {
    return (
      <AppShell crumb={crumb}>
        <ErrorState body={t("loading")} onRetry={() => dashboard.refetch()} />
      </AppShell>
    );
  }
  if (dashboard.isLoading || !dashboard.data) {
    return (
      <AppShell crumb={crumb}>
        <div style={s.shell}>
          <Skeleton height={32} width={280} />
          <Skeleton height={140} />
        </div>
      </AppShell>
    );
  }

  const d = dashboard.data;
  const noRuns = d.cases_total === 0 || d.trend.length === 0;

  return (
    <AppShell crumb={crumb}>
      <div style={s.shell}>
        <div style={s.header}>
          <div>
            <Link href="/eval" style={s.back}>
              {t("backToAllAgents")}
            </Link>
            <h1 style={s.h1}>
              {agent?.name ?? "…"}
              {agent && <span style={s.modelTag}>{agent.model}</span>}
            </h1>
            <p style={s.subtitle}>{t("detailSubtitle", { runs: d.trend.length, cases: d.cases_total })}</p>
          </div>
          <Button
            kind="primary"
            icon="Play"
            loading={runEval.isPending}
            onClick={() => runEval.mutate({ kind: "agent", id: agentId })}
          >
            {t("runEval", { count: d.cases_total })}
          </Button>
        </div>

        {d.alert && (
          <div style={s.alertBanner}>
            <Icon.AlertTriangle size={16} />
            {d.alert}
          </div>
        )}

        {noRuns ? (
          <EmptyState icon="FlaskConical" title={t("defaultTitle")} body={t("noRuns")} />
        ) : (
          <>
            <div style={s.cards}>
              <MetricCard
                label={t("metrics.recall")}
                value={formatPct(d.current.recall)}
                delta={d.delta.recall}
                trend={d.trend.map((p) => p.recall)}
                color="var(--accent)"
              />
              <MetricCard
                label={t("metrics.precision")}
                value={formatPct(d.current.precision)}
                delta={d.delta.precision}
                trend={d.trend.map((p) => p.precision)}
                color="var(--ok)"
              />
              <MetricCard
                label={t("metrics.citationAccuracy")}
                value={formatPct(d.current.citation_accuracy)}
                delta={d.delta.citation_accuracy}
                trend={d.trend.map((p) => p.citation_accuracy)}
                color="var(--warn)"
              />
            </div>

            <section style={s.section}>
              <h2 style={s.h2}>{t("metricTrend")}</h2>
              <LineChart
                series={[
                  { name: t("legend.recall"), color: "var(--accent)", data: d.trend.map((p) => p.recall) },
                  { name: t("legend.precision"), color: "var(--ok)", data: d.trend.map((p) => p.precision) },
                  { name: t("legend.citation"), color: "var(--warn)", data: d.trend.map((p) => p.citation_accuracy) },
                ]}
              />
            </section>

            <section style={s.section}>
              <div style={s.header}>
                <h2 style={s.h2}>{t("recentRuns")}</h2>
                <Button
                  kind="primary"
                  size="sm"
                  icon="GitBranch"
                  disabled={selected.length !== 2}
                  onClick={() => setCompareOpen(true)}
                >
                  {t("compare")} {selected.length > 0 && `(${t("selectedCount", { count: selected.length })})`}
                </Button>
              </div>
              <div style={s.table}>
                <div style={s.tableHeaderRow}>
                  <span />
                  <span>{t("table.ranAt")}</span>
                  <span>{t("table.recall")}</span>
                  <span>{t("table.precision")}</span>
                  <span>{t("table.citation")}</span>
                  <span>{t("table.pass")}</span>
                  <span>{t("table.cost")}</span>
                </div>
                {rows.map((r) => (
                  <div key={r.batchId} style={s.tableRow}>
                    <Checkbox checked={selected.includes(r.batchId)} onChange={() => toggleSelect(r.batchId)} />
                    <span>{new Date(r.ranAt).toLocaleString()}</span>
                    <span>{formatPct(r.recall)}</span>
                    <span>{formatPct(r.precision)}</span>
                    <span>{formatPct(r.citation)}</span>
                    <span>
                      {r.passed}/{r.total}
                    </span>
                    <span>{formatCost(r.cost)}</span>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </div>

      {compareOpen && selected.length === 2 && (
        <CompareRunsModal
          owner={{ kind: "agent", id: agentId }}
          runA={selected[0]!}
          runB={selected[1]!}
          onClose={() => setCompareOpen(false)}
        />
      )}
    </AppShell>
  );
}
