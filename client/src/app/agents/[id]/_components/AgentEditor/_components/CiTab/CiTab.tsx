"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, Button, EmptyState, ErrorState, Icon, SelectInput, Skeleton } from "@devdigest/ui";
import type { Agent, CiFailOn } from "@devdigest/shared";
import { useAgentCi, useRefreshCi } from "@/lib/hooks/ci";
import { useUpdateAgent } from "@/lib/hooks/agents";
import { formatCost } from "@/lib/format-cost";
import { statusColor } from "@/lib/ci-status";
import { ExportWizard } from "./_components/ExportWizard";
import { formatRelativeTime } from "./helpers";
import { s } from "./styles";

const CI_FAIL_ON_VALUES: readonly CiFailOn[] = ["never", "critical", "warning", "any"];

/**
 * CI tab (screenshot 5, US-11): installations grouped by target repo (status
 * + relative timestamp), this agent's CI run history, a "Fail CI on"
 * selector (AC-23 — same field as Config → CI gate), and "+ Add to CI" /
 * "Update CI config" opening the Export Wizard.
 */
export function CiTab({ agent }: { agent: Agent }) {
  const t = useTranslations("ci.ciTab");
  const tw = useTranslations("ci.exportWizard");
  const tr = useTranslations("ci.runs");
  const ta = useTranslations("agents.config");
  const ci = useAgentCi(agent.id);
  const refresh = useRefreshCi();
  const update = useUpdateAgent();
  const [wizardOpen, setWizardOpen] = React.useState(false);

  const ciFailOnOptions = CI_FAIL_ON_VALUES.map((v) => ({ value: v, label: ta(`ciFailOnOptions.${v}`) }));

  if (ci.isError) {
    return <ErrorState body={t("heading")} onRetry={() => ci.refetch()} />;
  }
  if (ci.isLoading || !ci.data) {
    return (
      <div style={s.wrap}>
        <Skeleton height={32} width={280} />
        <Skeleton height={140} />
      </div>
    );
  }

  const { installations, runs } = ci.data;

  return (
    <div style={s.wrap}>
      <div style={s.header}>
        <div style={s.headerLeft}>
          <h2 style={s.h2}>{t("heading")}</h2>
          {installations.length > 0 && <span style={s.pill}>{t("activeIn", { count: installations.length })}</span>}
        </div>
        <div style={s.headerActions}>
          <Button
            kind="secondary"
            size="sm"
            icon="RefreshCw"
            loading={refresh.isPending}
            disabled={installations.length === 0}
            onClick={() => refresh.mutate(agent.id)}
          >
            {refresh.isPending ? tr("refreshing") : tr("refresh")}
          </Button>
          {installations.length > 0 && (
            <Button kind="secondary" size="sm" icon="Settings" onClick={() => setWizardOpen(true)}>
              {t("updateConfig")}
            </Button>
          )}
          <Button kind="primary" size="sm" icon="Plus" onClick={() => setWizardOpen(true)}>
            {t("addToCi")}
          </Button>
        </div>
      </div>
      <p style={s.subtitle}>{t("subtitle")}</p>

      <div style={s.section}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Icon.Gauge size={14} />
          <span style={{ fontSize: 13, fontWeight: 600 }}>{t("failOnLabel")}</span>
          <SelectInput
            value={agent.ci_fail_on}
            onChange={(v) => update.mutate({ id: agent.id, patch: { ci_fail_on: v as CiFailOn } })}
            options={ciFailOnOptions}
          />
        </div>
        <p style={s.hint}>{t("failOnHint")}</p>
      </div>

      <div style={s.section}>
        <span style={s.sectionHeading}>{t("installationsHeading")}</span>
        {installations.length === 0 ? (
          <EmptyState icon="Workflow" title={t("heading")} body={t("empty")} />
        ) : (
          installations.map((inst) => (
            <div key={inst.id} style={s.installRow}>
              <div style={s.installLeft}>
                <Icon.GitBranch size={15} />
                <span style={s.repoName}>{inst.repo}</span>
                <Badge>{tw("targets.gha")}</Badge>
              </div>
              <div style={s.installRight}>
                <span style={s.statusDot(statusColor(runs.find((r) => r.ci_installation_id === inst.id)?.status))} />
                <span style={s.hint}>{t("installed", { date: formatRelativeTime(inst.installed_at) })}</span>
              </div>
            </div>
          ))
        )}
        {installations.length > 0 && (
          <button style={s.addRepoRow} onClick={() => setWizardOpen(true)}>
            {t("addRepository")}
          </button>
        )}
      </div>

      <div style={s.section}>
        <span style={s.sectionHeading}>{t("runHistoryHeading")}</span>
        {runs.length === 0 ? (
          <p style={s.hint}>{t("noRuns")}</p>
        ) : (
          <div style={s.table}>
            <div style={s.tableHeaderRow}>
              <span>{tr("table.pullRequest")}</span>
              <span>{tr("table.status")}</span>
              <span>{tr("table.findings")}</span>
              <span>{tr("table.cost")}</span>
              <span>{tr("table.duration")}</span>
              <span>{tr("table.actions")}</span>
            </div>
            {runs.map((r) => (
              <div key={r.id} style={s.tableRow}>
                <span>{r.pr_number != null ? `#${r.pr_number}` : "—"}</span>
                <span style={{ color: statusColor(r.status) }}>
                  {r.status ? tr(`status.${r.status}`) : "—"}
                </span>
                <span>{r.findings_count ?? "—"}</span>
                <span>{formatCost(r.cost_usd)}</span>
                <span>{r.duration_s != null ? `${Math.round(r.duration_s)}s` : "—"}</span>
                <span>
                  {r.github_url ? (
                    <a href={r.github_url} target="_blank" rel="noreferrer" style={{ color: "var(--accent)" }}>
                      {tr("view")}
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

      {wizardOpen && <ExportWizard agent={agent} onClose={() => setWizardOpen(false)} />}
    </div>
  );
}
