/* EvalDashboardView — the workspace-level `/eval` route (SPEC-03 AC-36, US-15,
   design `05-target-eval-dashboard.png`): every reviewer agent with its
   aggregated recall/precision/citation_accuracy + trend sparkline, and a
   "Recent eval runs · all agents" table linking to each agent's eval detail.
   Workspace-global — no `useActiveRepo()` (client INSIGHTS 2026-06-22 /
   spec Decision 5). Client component: pulls the `@devdigest/ui` chart barrel. */
"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Button, EmptyState, ErrorState, Skeleton, Sparkline } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { useEvalDashboard, useRunEval } from "@/lib/hooks/eval";
import { useDocumentTitle } from "@/lib/hooks/use-document-title";
import { formatCost } from "@/lib/format-cost";
import { routes } from "@/lib/routes";
import { formatPct } from "../../_lib/helpers";
import { s } from "./styles";

export function EvalDashboardView() {
  const t = useTranslations("eval.dashboard");
  const router = useRouter();
  useDocumentTitle(t("defaultTitle"));
  const dashboard = useEvalDashboard();
  const runAll = useRunEval();

  const crumb = [{ label: "Skills Lab" }, { label: t("defaultTitle") }];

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
          <Skeleton height={200} />
        </div>
      </AppShell>
    );
  }

  const { agents, recent_runs } = dashboard.data;
  const runAllAgents = () => {
    for (const { agent } of agents) runAll.mutate({ kind: "agent", id: agent.id });
  };
  // `recent_runs` rows only carry `owner_kind`/`owner_id` (Contracts §6) — look
  // up the agent's display name from the `agents` summary already on this
  // payload; skill-owned rows have no skill list here, so fall back to the id.
  const agentNameById = new Map(agents.map(({ agent }) => [agent.id, agent.name]));
  const ownerLabel = (ownerKind: string, ownerId: string) =>
    ownerKind === "agent" ? (agentNameById.get(ownerId) ?? ownerId) : ownerId;

  return (
    <AppShell crumb={crumb}>
      <div style={s.shell}>
        <div style={s.header}>
          <div>
            <h1 style={s.h1}>{t("defaultTitle")}</h1>
            <p style={s.subtitle}>{t("subtitle")}</p>
          </div>
          <Button kind="primary" icon="Play" loading={runAll.isPending} disabled={agents.length === 0} onClick={runAllAgents}>
            {t("runAllAgents")}
          </Button>
        </div>

        {agents.length === 0 ? (
          <EmptyState icon="FlaskConical" title={t("defaultTitle")} body={t("noRuns")} />
        ) : (
          <>
            <section style={s.section}>
              <h2 style={s.h2}>{t("agentsHeading")}</h2>
              <div style={s.agentList}>
                {agents.map(({ agent, current, trend }) => (
                  <div
                    key={agent.id}
                    style={s.agentRow}
                    role="button"
                    tabIndex={0}
                    onClick={() => router.push(routes.evalDetail(agent.id))}
                    onKeyDown={(e) => e.key === "Enter" && router.push(routes.evalDetail(agent.id))}
                  >
                    <div style={s.agentMain}>
                      <span style={s.agentName}>{agent.name}</span>
                      <span style={s.agentModel}>{agent.model}</span>
                    </div>
                    <Sparkline data={trend.map((p) => p.recall)} w={64} h={22} />
                    <div style={s.metricCol}>
                      <span style={s.metricLabel}>{t("legend.recall")}</span>
                      <span style={s.metricValue("var(--accent)")}>{formatPct(current.recall)}</span>
                    </div>
                    <div style={s.metricCol}>
                      <span style={s.metricLabel}>{t("legend.precision")}</span>
                      <span style={s.metricValue("var(--ok)")}>{formatPct(current.precision)}</span>
                    </div>
                    <div style={s.metricCol}>
                      <span style={s.metricLabel}>{t("legend.citation")}</span>
                      <span style={s.metricValue("var(--warn)")}>{formatPct(current.citation_accuracy)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section style={s.section}>
              <h2 style={s.h2}>{t("recentRunsAllAgents")}</h2>
              {recent_runs.length === 0 ? (
                <p style={s.hint}>{t("noRuns")}</p>
              ) : (
                <div style={s.table}>
                  <div style={s.tableHeaderRow}>
                    <span>{t("table.agent")}</span>
                    <span>{t("table.case")}</span>
                    <span>{t("table.ranAt")}</span>
                    <span>{t("table.pass")}</span>
                    <span>{t("table.recall")}</span>
                    <span>{t("table.precision")}</span>
                    <span>{t("table.citation")}</span>
                    <span>{t("table.cost")}</span>
                  </div>
                  {recent_runs.map((r) => (
                    <div
                      key={r.id}
                      style={{ ...s.tableRow, cursor: r.owner_kind === "agent" ? "pointer" : "default" }}
                      role="button"
                      tabIndex={0}
                      onClick={() => r.owner_kind === "agent" && router.push(routes.evalDetail(r.owner_id))}
                    >
                      <span>{ownerLabel(r.owner_kind, r.owner_id)}</span>
                      <span>{r.case_name ?? "—"}</span>
                      <span>{new Date(r.ran_at).toLocaleString()}</span>
                      <span>{r.status ?? "—"}</span>
                      <span>{formatPct(r.recall)}</span>
                      <span>{formatPct(r.precision)}</span>
                      <span>{formatPct(r.citation_accuracy)}</span>
                      <span>{formatCost(r.cost_usd)}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </AppShell>
  );
}
