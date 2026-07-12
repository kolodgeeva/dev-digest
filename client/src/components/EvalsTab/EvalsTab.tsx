/* EvalsTab — the owner's (agent or skill) regression suite (SPEC-03 — reworked
   2026-07-11, design `08-target-agenteditor-evalstab.png`). Reused by both the
   Agent Editor and (B6) the SkillEditor: metric tiles + a case list with
   per-case Run/Edit/Delete + "New eval case" + "Run all evals" + (agent-owner
   only) a "View full dashboard →" link. Run history + the two-run compare
   view moved out to `/eval/[agentId]` (AC-22, AC-37). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Button, EmptyState, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import type { EvalCase, EvalRun } from "@devdigest/shared";
import {
  type EvalOwner,
  useAgentEvalDashboard,
  useDeleteEvalCase,
  useEvalCases,
  useEvalHistory,
  useRunEval,
  useRunSingleCaseEval,
  useSkillEvalDashboard,
} from "@/lib/hooks/eval";
import { routes } from "@/lib/routes";
import { MetricTile } from "./_components/MetricTile";
import { CaseRow } from "./_components/CaseRow";
import { EvalCaseModal } from "@/components/EvalCaseModal";
import type { EvalCaseModalMode } from "@/components/EvalCaseModal";
import { latestRunByCase, formatPct } from "./helpers";
import { s } from "./styles";

export function EvalsTab({ owner, ownerLabel }: { owner: EvalOwner; ownerLabel: string }) {
  const t = useTranslations("eval.evalsTab");
  const tm = useTranslations("eval.dashboard.metrics");
  const router = useRouter();
  const cases = useEvalCases(owner);
  const history = useEvalHistory(owner);
  const agentDashboard = useAgentEvalDashboard(owner.kind === "agent" ? owner.id : null);
  const skillDashboard = useSkillEvalDashboard(owner.kind === "skill" ? owner.id : null);
  const runEval = useRunEval();
  const runSingle = useRunSingleCaseEval();
  const deleteCase = useDeleteEvalCase();
  const [lastRun, setLastRun] = React.useState<EvalRun | null>(null);
  const [modalMode, setModalMode] = React.useState<EvalCaseModalMode | null>(null);

  const latestByCase = React.useMemo(() => latestRunByCase(history.data ?? []), [history.data]);

  if (cases.isError) return <ErrorState body={t("casesHeading")} onRetry={() => cases.refetch()} />;
  if (cases.isLoading) {
    return (
      <div style={s.wrap}>
        <Skeleton height={56} />
        <Skeleton height={56} />
      </div>
    );
  }

  const allCases = cases.data ?? [];
  const passing = allCases.filter((c) => latestByCase.get(c.id)?.status === "pass").length;
  const tiles = lastRun ?? (owner.kind === "agent" ? agentDashboard.data?.current : skillDashboard.data?.current);

  const openEdit = (c: EvalCase) => setModalMode({ kind: "edit", evalCase: c });

  return (
    <div style={s.wrap}>
      {/* 1. Latest metric tiles (AC-22) */}
      <section style={s.section}>
        <div style={s.header}>
          <div style={s.headerLeft}>
            <h2 style={s.h2}>
              <Icon.Activity size={15} /> {t("metricsTitle")}
            </h2>
          </div>
          {owner.kind === "agent" && (
            <button style={s.viewDashboardLink} onClick={() => router.push(routes.evalDetail(owner.id))}>
              {t("viewDashboard")}
            </button>
          )}
        </div>
        <p style={s.hint}>{t("metricsSubtitle")}</p>
        {tiles && (
          <div style={s.tiles}>
            <MetricTile label={tm("recall")} value={formatPct(tiles.recall)} />
            <MetricTile label={tm("precision")} value={formatPct(tiles.precision)} />
            <MetricTile label={tm("citationAccuracy")} value={formatPct(tiles.citation_accuracy ?? 0)} />
            <MetricTile label={t("metrics.tracesPassed")} value={`${tiles.traces_passed}/${tiles.traces_total}`} />
          </div>
        )}
      </section>

      {/* 2. Case list + Run all evals / New eval case (AC-5, AC-22, US-2) */}
      <section style={s.section}>
        <div style={s.header}>
          <div style={s.headerLeft}>
            <h2 style={s.h2}>{t("casesHeading")}</h2>
            <span style={s.count}>{t("caseCount", { passing, total: allCases.length })}</span>
          </div>
          <div style={s.headerActions}>
            <Button
              kind="secondary"
              size="sm"
              icon="Play"
              loading={runEval.isPending}
              disabled={allCases.length === 0}
              onClick={() => runEval.mutate(owner, { onSuccess: setLastRun })}
            >
              {t("runAll")}
            </Button>
            <Button kind="primary" size="sm" icon="Plus" onClick={() => setModalMode({ kind: "new" })}>
              {t("newCase")}
            </Button>
          </div>
        </div>
        {runEval.isError && <span style={s.hint}>{(runEval.error as Error).message}</span>}

        {allCases.length === 0 ? (
          <EmptyState icon="FlaskConical" title={t("casesHeading")} body={t("emptyCases")} />
        ) : (
          <div style={s.caseList}>
            {allCases.map((c) => (
              <CaseRow
                key={c.id}
                evalCase={c}
                lastRun={latestByCase.get(c.id)}
                onRun={() => runSingle.mutate({ owner, caseId: c.id })}
                onEdit={() => openEdit(c)}
                onDelete={() => {
                  if (window.confirm(t("deleteConfirm", { name: c.name }))) {
                    deleteCase.mutate({ owner, caseId: c.id });
                  }
                }}
                runPending={runSingle.isPending && runSingle.variables?.caseId === c.id}
                deletePending={deleteCase.isPending && deleteCase.variables?.caseId === c.id}
              />
            ))}
          </div>
        )}
      </section>

      {modalMode && (
        <EvalCaseModal
          owner={owner}
          ownerLabel={ownerLabel}
          mode={modalMode}
          lastRun={modalMode.kind === "edit" ? (latestByCase.get(modalMode.evalCase.id) ?? null) : null}
          onClose={() => setModalMode(null)}
        />
      )}
    </div>
  );
}
