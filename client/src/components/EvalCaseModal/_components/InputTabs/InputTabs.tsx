/* InputTabs — the EvalCaseModal's "Input" view: Diff / Files / PR meta
   (SPEC-03 AC-34). Read-only for a finding-promoted or already-saved case
   (the frozen input); editable when hand-authoring a new case. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Tabs, Textarea, TextInput } from "@devdigest/ui";
import { s } from "./styles";

export type InputTabKey = "diff" | "files" | "prMeta";

export function InputTabs({
  readOnly,
  diff,
  onDiffChange,
  diffReadOnlyHint,
  filesText,
  onFilesChange,
  metaTitle,
  onMetaTitleChange,
  metaBody,
  onMetaBodyChange,
}: {
  readOnly: boolean;
  diff: string;
  onDiffChange?: (v: string) => void;
  /** Shown instead of the (unavailable) frozen diff text when opened from a
   *  finding that hasn't been persisted as a case yet. */
  diffReadOnlyHint?: string;
  filesText: string;
  onFilesChange?: (v: string) => void;
  metaTitle: string;
  onMetaTitleChange?: (v: string) => void;
  metaBody: string;
  onMetaBodyChange?: (v: string) => void;
}) {
  const t = useTranslations("eval.caseEditor");
  const [tab, setTab] = React.useState<InputTabKey>("diff");
  const tabs = [
    { key: "diff", label: t("tabs.diff") },
    { key: "files", label: t("tabs.files") },
    { key: "prMeta", label: t("tabs.prMeta") },
  ];

  return (
    <div>
      <Tabs tabs={tabs} value={tab} onChange={(k) => setTab(k as InputTabKey)} pad="0" />
      <div style={s.tabBody}>
        {tab === "diff" &&
          (readOnly ? (
            <pre style={s.readOnlyBlock}>{diff || diffReadOnlyHint}</pre>
          ) : (
            <Textarea value={diff} onChange={onDiffChange} rows={14} mono placeholder={t("diffPlaceholder")} />
          ))}
        {tab === "files" &&
          (readOnly ? (
            <pre style={s.readOnlyBlock}>{filesText || "—"}</pre>
          ) : (
            <Textarea value={filesText} onChange={onFilesChange} rows={8} mono placeholder={t("filesPlaceholder")} />
          ))}
        {tab === "prMeta" && (
          <div style={s.metaFields}>
            <div>
              <div style={s.metaLabel}>{t("titleLabel")}</div>
              {readOnly ? (
                <div style={s.metaReadOnly}>{metaTitle || "—"}</div>
              ) : (
                <TextInput value={metaTitle} onChange={onMetaTitleChange} placeholder={t("titlePlaceholder")} />
              )}
            </div>
            <div>
              <div style={s.metaLabel}>{t("bodyLabel")}</div>
              {readOnly ? (
                <div style={s.metaReadOnly}>{metaBody || "—"}</div>
              ) : (
                <Textarea value={metaBody} onChange={onMetaBodyChange} rows={4} placeholder={t("bodyPlaceholder")} />
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
