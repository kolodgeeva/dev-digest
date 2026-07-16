"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Button, EmptyState, ErrorState, SelectInput, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { useCiRuns, useRefreshCi } from "@/lib/hooks/ci";
import { useAgents } from "@/lib/hooks/agents";
import { useDocumentTitle } from "@/lib/hooks/use-document-title";
import { formatCost } from "@/lib/format-cost";
import { statusColor } from "@/lib/ci-status";
import { s } from "./styles";

/**
 * Workspace `/ci-runs` page (AC-28/30, US-12): every ingested run — PR,
 * repo (from the GitHub link), agent, status, findings, cost, duration, and
 * a link to the Actions job. Manual "Refresh" only (AC-30a) — no
 * auto-poll/interval anywhere in this component.
 */
export function CiRunsView() {
  const t = useTranslations("ci.runs");
  useDocumentTitle(t("title"));
  const [agentId, setAgentId] = React.useState<string>("");
  const agents = useAgents();
  const runs = useCiRuns(agentId || undefined);
  const refresh = useRefreshCi();

  const crumb = [{ label: "Workspace" }, { label: t("title") }];

  const agentOptions = [
    { value: "", label: t("filters.allAgents") },
    ...(agents.data ?? []).map((a) => ({ value: a.id, label: a.name })),
  ];

  if (runs.isError) {
    return (
      <AppShell crumb={crumb}>
        <ErrorState body={t("emptyBody")} onRetry={() => runs.refetch()} />
      </AppShell>
    );
  }

  return (
    <AppShell crumb={crumb}>
      <div style={s.shell}>
        <div style={s.header}>
          <div>
            <h1 style={s.h1}>{t("title")}</h1>
            <p style={s.subtitle}>{t("subtitle")}</p>
          </div>
          <div style={s.headerActions}>
            <div style={s.filterSelect}>
              <SelectInput value={agentId} onChange={setAgentId} options={agentOptions} />
            </div>
            <Button kind="secondary" icon="RefreshCw" loading={refresh.isPending} onClick={() => refresh.mutate(agentId || undefined)}>
              {refresh.isPending ? t("refreshing") : t("refresh")}
            </Button>
          </div>
        </div>

        {runs.isLoading || !runs.data ? (
          <Skeleton height={200} />
        ) : runs.data.length === 0 ? (
          <EmptyState icon="Workflow" title={t("emptyTitle")} body={t("emptyBody")} />
        ) : (
          <div style={s.table}>
            <div style={s.headerRow}>
              <span>{t("table.timestamp")}</span>
              <span>{t("table.pullRequest")}</span>
              <span>{t("table.repo")}</span>
              <span>{t("table.agent")}</span>
              <span>{t("table.status")}</span>
              <span>{t("table.findings")}</span>
              <span>{t("table.cost")}</span>
              <span>{t("table.duration")}</span>
              <span>{t("table.actions")}</span>
            </div>
            {runs.data.map((r) => (
              <div key={r.id} style={s.row}>
                <span>{r.ran_at ? new Date(r.ran_at).toLocaleString() : "—"}</span>
                <span>{r.pr_number != null ? `#${r.pr_number}` : "—"}</span>
                <span>{r.repo ?? "—"}</span>
                <span>{r.agent ?? "—"}</span>
                <span>
                  <span style={s.statusDot(statusColor(r.status))} />
                  {r.status ? t(`status.${r.status}`) : "—"}
                </span>
                <span>{r.findings_count ?? "—"}</span>
                <span>{formatCost(r.cost_usd)}</span>
                <span>{r.duration_s != null ? `${Math.round(r.duration_s)}s` : "—"}</span>
                <span>
                  {r.github_url ? (
                    <a href={r.github_url} target="_blank" rel="noreferrer" style={s.link}>
                      {t("view")}
                    </a>
                  ) : (
                    "—"
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
