/* CaseRow — one eval case in the Evals tab's case list: pass/fail indicator,
   name + "expected N, got M" subtitle, an expectation badge, and per-case
   Run/Edit/Delete icon buttons (SPEC-03 AC-22, design
   `08-target-agenteditor-evalstab.png`). */
"use client";

import { useTranslations } from "next-intl";
import { Icon, IconBtn } from "@devdigest/ui";
import type { EvalCase, EvalRunRecord } from "@devdigest/shared";
import { actualCount, normalizeExpectedOutput } from "../../helpers";
import { s } from "../../styles";

export function CaseRow({
  evalCase,
  lastRun,
  onRun,
  onEdit,
  onDelete,
  runPending,
  deletePending,
}: {
  evalCase: EvalCase;
  lastRun?: EvalRunRecord;
  onRun: () => void;
  onEdit: () => void;
  onDelete: () => void;
  runPending: boolean;
  deletePending: boolean;
}) {
  const t = useTranslations("eval.evalsTab");
  const expected = normalizeExpectedOutput(evalCase.expected_output);
  const status = lastRun?.status ?? "never";
  const StatusIcon =
    status === "pass" ? Icon.CheckCircle : status === "fail" ? Icon.XCircle : status === "errored" ? Icon.AlertTriangle : Icon.Dot;

  return (
    <div style={s.caseRow}>
      <StatusIcon size={16} style={s.caseStatusIcon(status)} />
      <div style={s.caseMain}>
        <span style={s.caseName}>{evalCase.name}</span>
        <span style={s.caseSubtitle}>
          {lastRun ? t("expectedGot", { expected: expected.length, actual: actualCount(lastRun, expected.length) }) : t("neverRun")}
        </span>
      </div>
      <span style={s.caseBadge(expected.length === 0)}>
        {expected.length === 0
          ? "empty []"
          : [expected[0]!.severity, expected[0]!.category].filter(Boolean).join(" · ") || t("mustFind")}
      </span>
      <div style={s.caseActions}>
        <IconBtn icon="Play" label={t("run")} onClick={onRun} active={runPending} />
        <IconBtn icon="Edit" label={t("edit")} onClick={onEdit} />
        <IconBtn icon="Trash" label={t("delete")} onClick={onDelete} active={deletePending} danger />
      </div>
    </div>
  );
}
