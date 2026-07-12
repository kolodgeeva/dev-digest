/* EvalCaseModal — author/edit an eval case + optionally run it (SPEC-03
   AC-34/35, design `09-target-evalcasemodal.png`). Opened from `FindingCard`'s
   "Turn into eval case" (pre-filled, read-only Input), the Evals tab's Edit
   action (existing case, read-only Input), or "New eval case" (empty,
   editable Input). Name + Expected output are always editable. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Modal, Button, Toggle, TextInput } from "@devdigest/ui";
import type { EvalCase, EvalRunResult } from "@devdigest/shared";
import {
  useCreateEvalCase,
  useCreateEvalCaseManual,
  useEditEvalCase,
  useRunSingleCaseEval,
} from "@/lib/hooks/eval";
import { formatCost } from "@/lib/format-cost";
import { InputTabs } from "./_components/InputTabs";
import { ExpectedOutputEditor } from "./_components/ExpectedOutputEditor";
import {
  deriveExpectedFromFinding,
  metaFromInput,
  normalizeExpectedOutput,
  parseExpectedOutput,
  parseJsonLoose,
  toJsonText,
} from "./helpers";
import type { EvalCaseModalProps } from "./types";
import { s } from "./styles";

export function EvalCaseModal({ owner, ownerLabel, mode, lastRun, onClose, onSaved }: EvalCaseModalProps) {
  const t = useTranslations("eval.caseEditor");

  const initialName = mode.kind === "edit" ? mode.evalCase.name : mode.kind === "from-finding" ? mode.finding.title : "";
  const initialExpected =
    mode.kind === "edit"
      ? toJsonText(normalizeExpectedOutput(mode.evalCase.expected_output))
      : mode.kind === "from-finding"
        ? toJsonText(deriveExpectedFromFinding(mode.finding))
        : toJsonText([]);
  const initialMeta = mode.kind === "edit" ? metaFromInput(mode.evalCase.input_meta) : { title: "", body: "" };

  const [name, setName] = React.useState(initialName);
  const [expectedText, setExpectedText] = React.useState(initialExpected);
  const [diff, setDiff] = React.useState(mode.kind === "edit" ? mode.evalCase.input_diff : "");
  const [filesText, setFilesText] = React.useState(mode.kind === "edit" ? toJsonText(mode.evalCase.input_files) : "");
  const [metaTitle, setMetaTitle] = React.useState(initialMeta.title);
  const [metaBody, setMetaBody] = React.useState(initialMeta.body);
  const [runOnSave, setRunOnSave] = React.useState(true);
  const [justRan, setJustRan] = React.useState<EvalRunResult | null>(null);
  const [saveError, setSaveError] = React.useState<string | null>(null);

  const createFromFinding = useCreateEvalCase();
  const createManual = useCreateEvalCaseManual();
  const editCase = useEditEvalCase();
  const runSingle = useRunSingleCaseEval();

  const { value: expected, error: expectedError } = parseExpectedOutput(expectedText);
  const nameValid = name.trim().length > 0;
  const filesParsed = mode.kind === "new" ? parseJsonLoose(filesText) : { value: undefined, ok: true };
  const diffValid = mode.kind !== "new" || diff.trim().length > 0;
  const canSave = nameValid && !expectedError && filesParsed.ok && diffValid;
  const saving = createFromFinding.isPending || createManual.isPending || editCase.isPending;
  const running = runSingle.isPending;
  const existingCaseId = mode.kind === "edit" ? mode.evalCase.id : null;

  const handleSave = async () => {
    if (!canSave || !expected) return;
    setSaveError(null);
    try {
      let saved: EvalCase;
      if (mode.kind === "new") {
        const input_meta = metaTitle || metaBody ? { title: metaTitle, body: metaBody } : undefined;
        saved = await createManual.mutateAsync({
          owner,
          input: {
            name,
            input_diff: diff,
            input_files: filesParsed.value,
            input_meta,
            expected_output: expected,
          },
        });
      } else if (mode.kind === "from-finding") {
        // The from-finding create endpoint only accepts `finding_id` (Contracts
        // §2) — a follow-up edit persists any Name/Expected output the author
        // changed before Save (AC-1/2/25).
        const created = await createFromFinding.mutateAsync({ owner, findingId: mode.finding.id });
        saved = await editCase.mutateAsync({ owner, caseId: created.id, input: { name, expected_output: expected } });
      } else {
        saved = await editCase.mutateAsync({ owner, caseId: mode.evalCase.id, input: { name, expected_output: expected } });
      }
      if (runOnSave) {
        const result = await runSingle.mutateAsync({ owner, caseId: saved.id });
        setJustRan(result);
      }
      onSaved?.(saved);
      onClose();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleRunCase = async () => {
    if (!existingCaseId) return;
    setSaveError(null);
    try {
      const result = await runSingle.mutateAsync({ owner, caseId: existingCaseId });
      setJustRan(result);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    }
  };

  const status = runStatus(justRan, lastRun);

  return (
    <Modal
      width={1080}
      title={mode.kind === "edit" ? t("caseTitle", { name: mode.evalCase.name }) : t("newCase")}
      subtitle={ownerLabel ? t("subtitle", { owner: ownerLabel }) : undefined}
      onClose={onClose}
      footer={
        <div style={s.footer}>
          <div style={s.runOnSaveRow}>
            <Toggle on={runOnSave} onChange={setRunOnSave} />
            {t("runOnSave")}
          </div>
          <div style={s.footerActions}>
            <Button kind="secondary" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button
              kind="secondary"
              icon="Play"
              loading={running}
              disabled={!existingCaseId || running}
              onClick={handleRunCase}
            >
              {t("runCase")}
            </Button>
            <Button kind="primary" icon="Check" loading={saving} disabled={!canSave || saving} onClick={handleSave}>
              {t("save")}
            </Button>
          </div>
        </div>
      }
    >
      <div style={s.body}>
        <div style={s.left}>
          <div>
            <div style={s.fieldLabel}>{t("nameLabel")} *</div>
            <TextInput value={name} onChange={setName} placeholder={t("namePlaceholder")} />
          </div>
          <div>
            <div style={s.fieldLabel}>{t("inputLabel")}</div>
            <InputTabs
              readOnly={mode.kind !== "new"}
              diff={diff}
              onDiffChange={setDiff}
              diffReadOnlyHint={mode.kind === "from-finding" ? t("diffFromFindingHint") : undefined}
              filesText={filesText}
              onFilesChange={setFilesText}
              metaTitle={metaTitle}
              onMetaTitleChange={setMetaTitle}
              metaBody={metaBody}
              onMetaBodyChange={setMetaBody}
            />
          </div>
        </div>
        <div style={s.right}>
          <ExpectedOutputEditor text={expectedText} onChange={setExpectedText} />
          {status && (
            <div style={s.lastRun(status.pass)}>
              {status.pass ? t("lastRunPassed") : t("lastRunFailed")} ·{" "}
              {t("resultSummary", {
                recall: Math.round(status.recall * 100),
                precision: Math.round(status.precision * 100),
                citation: Math.round(status.citation * 100),
                duration: status.durationS.toFixed(1),
              })}{" "}
              · {formatCost(status.cost)}
            </div>
          )}
          {saveError && <span style={s.error}>{saveError}</span>}
        </div>
      </div>
    </Modal>
  );
}

interface RunStatus {
  pass: boolean;
  recall: number;
  precision: number;
  citation: number;
  durationS: number;
  cost: number | null;
}

function runStatus(
  justRan: EvalRunResult | null,
  lastRun: EvalCaseModalProps["lastRun"],
): RunStatus | null {
  if (justRan) {
    const r = justRan.result;
    return {
      pass: r.traces_total > 0 && r.traces_passed >= r.traces_total,
      recall: r.recall,
      precision: r.precision,
      citation: r.citation_accuracy,
      durationS: r.duration_ms / 1000,
      cost: r.cost_usd,
    };
  }
  if (lastRun && lastRun.status && lastRun.status !== "errored") {
    return {
      pass: lastRun.status === "pass",
      recall: lastRun.recall ?? 0,
      precision: lastRun.precision ?? 0,
      citation: lastRun.citation_accuracy ?? 0,
      durationS: (lastRun.duration_ms ?? 0) / 1000,
      cost: lastRun.cost_usd,
    };
  }
  return null;
}
