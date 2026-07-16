/* ConfigureRunView — the /multi-agent-review/new Configure-run page (SPEC-04).
   Empty state (mockup #2): step 1 PR select; step 2 greyed "Pick a pull
   request first"; disabled run button. PR-selected state (mockup #3): agent
   rows (name + one-line summary + `time · cost` estimate), "Select all", and
   a footer run button with an inline aggregate `≈ time · cost · parallel
   fan-out` (+ a mixed-history note, AC-29). */
"use client";

import { useTranslations } from "next-intl";
import { Button, SelectInput } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { useDocumentTitle } from "@/lib/hooks/use-document-title";
import { formatDuration } from "@/lib/format-duration";
import { formatCost } from "@/lib/format-cost";
import { useConfigureRunPage } from "../../_lib/useConfigureRunPage";
import { AgentEstimateRow } from "../AgentEstimateRow";
import { s } from "./styles";

export function ConfigureRunView() {
  const t = useTranslations("multiAgentReview");
  const tp = useTranslations("prReview");
  useDocumentTitle(t("configure.title"));
  const {
    pulls,
    agents,
    prId,
    setPrId,
    checked,
    toggle,
    selectAll,
    estimateByAgent,
    aggregate,
    runChecked,
    running,
  } = useConfigureRunPage();

  const crumb = [{ label: t("breadcrumb.root") }, { label: t("breadcrumb.configure") }];
  const hasPr = !!prId;
  const prOptions = [
    { value: "", label: t("configure.selectPrPlaceholder") },
    ...pulls
      .filter((p): p is typeof p & { id: string } => !!p.id)
      .map((p) => ({ value: p.id, label: `#${p.number} ${p.title}` })),
  ];

  return (
    <AppShell crumb={crumb}>
      <div style={s.shell}>
        <div style={s.step}>
          <div style={s.stepLabel}>{t("configure.step1")}</div>
          <SelectInput value={prId ?? ""} onChange={(v) => setPrId(v || null)} options={prOptions} mono={false} />
        </div>

        <div style={s.step}>
          <div style={s.stepHeader}>
            <div style={s.stepLabel}>{t("configure.step2")}</div>
            {hasPr && agents.length > 0 && (
              <button type="button" style={s.selectAll} onClick={selectAll}>
                {t("configure.selectAll")}
              </button>
            )}
          </div>
          {!hasPr ? (
            <div style={s.emptyNote}>{t("configure.pickPrFirst")}</div>
          ) : agents.length === 0 ? (
            <div style={s.emptyNote}>{tp("agentPicker.noAgents")}</div>
          ) : (
            <div style={s.list}>
              {agents.map((a, i) => (
                <AgentEstimateRow
                  key={a.id}
                  index={i}
                  name={a.name}
                  description={a.description}
                  checked={checked.has(a.id)}
                  estimate={estimateByAgent.get(a.id)}
                  onToggle={() => toggle(a.id)}
                />
              ))}
            </div>
          )}
        </div>

        <div style={s.footer}>
          <div style={s.aggregate}>
            {checked.size > 0 && (
              <>
                {"≈ "}
                {formatDuration(aggregate.timeMs)} · {formatCost(aggregate.costUsd)} ·{" "}
                {t("configure.parallelFanOut")}
                {aggregate.excludedCount > 0 &&
                  ` · ${t("configure.excludedNote", { count: aggregate.excludedCount })}`}
              </>
            )}
          </div>
          <Button
            kind="primary"
            size="md"
            disabled={!hasPr || checked.size === 0}
            loading={running}
            onClick={runChecked}
          >
            {tp("agentPicker.run", { count: checked.size })}
          </Button>
        </div>
      </div>
    </AppShell>
  );
}
