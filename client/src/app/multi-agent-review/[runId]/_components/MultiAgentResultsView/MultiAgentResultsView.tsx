/* MultiAgentResultsView — the /multi-agent-review/[runId] results page
   (SPEC-04, mockups #4 Columns / #5 Tabs+detail). Header (title + view
   toggle + summary + Cancel all) → Columns or Tabs+detail body → the shared
   WhereAgentsDisagree block (both modes) → ONE RunTraceDrawer mounted at the
   page root, conditional on `traceRunId`, `running` wired so an in-flight
   member's trace opens straight to the Live log tab. */
"use client";

import { useTranslations } from "next-intl";
import { Skeleton, ErrorState } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import RunTraceDrawer from "@/components/RunTraceDrawer";
import { useDocumentTitle } from "@/lib/hooks/use-document-title";
import { useMultiAgentResultsPage } from "../../_lib/useMultiAgentResultsPage";
import { ResultsHeader } from "../ResultsHeader";
import { AgentColumn } from "../AgentColumn";
import { AgentTabDetail } from "../AgentTabDetail";
import { WhereAgentsDisagree } from "../WhereAgentsDisagree";
import { s } from "./styles";

export function MultiAgentResultsView() {
  const t = useTranslations("multiAgentReview");
  const {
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
    traceMember,
    setTraceRunId,
    anyRunning,
    cancelAll,
    cancelling,
  } = useMultiAgentResultsPage();

  useDocumentTitle(t("results.title"));
  const crumb = [{ label: t("breadcrumb.root") }];

  if (isLoading) {
    return (
      <AppShell crumb={crumb}>
        <div style={s.loading}>
          <Skeleton height={28} width={420} />
          <Skeleton height={200} />
        </div>
      </AppShell>
    );
  }

  if (isError || !run) {
    return (
      <AppShell crumb={crumb}>
        <ErrorState fullScreen title={t("results.errorTitle")} onRetry={() => refetch()} />
      </AppShell>
    );
  }

  return (
    <AppShell crumb={crumb}>
      <ResultsHeader
        prNumber={pull?.number}
        agentCount={members.length}
        completionLabel={run.completion_label}
        view={view}
        onSetView={setView}
        anyRunning={anyRunning}
        onCancelAll={cancelAll}
        cancelling={cancelling}
      />

      <div style={s.body}>
        {view === "columns" ? (
          <div style={s.columns}>
            {members.map((m, i) => (
              <AgentColumn
                key={m.run_id}
                index={i}
                member={m}
                findings={findingsByRun.get(m.run_id) ?? []}
                onViewTrace={() => setTraceRunId(m.run_id)}
              />
            ))}
          </div>
        ) : (
          <AgentTabDetail
            members={members}
            activeRunId={activeTabRunId}
            onSetActive={setActiveTab}
            findingsByRun={findingsByRun}
            prId={run.pr_id}
            onViewTrace={setTraceRunId}
          />
        )}

        <WhereAgentsDisagree groups={run.disagreement} />
      </div>

      {traceMember && (
        <RunTraceDrawer
          runId={traceMember.run_id}
          agentName={traceMember.agent_name}
          prNumber={pull?.number}
          findings={findingsByRun.get(traceMember.run_id) ?? []}
          running={traceMember.status === "running"}
          onClose={() => setTraceRunId(null)}
        />
      )}
    </AppShell>
  );
}
