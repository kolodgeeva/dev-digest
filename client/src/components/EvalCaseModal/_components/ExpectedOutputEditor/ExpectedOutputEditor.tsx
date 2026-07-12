/* ExpectedOutputEditor — the JSON editor over `ExpectedFinding[]` (SPEC-03
   Contracts §1, AC-34): a validity badge + a "Finding skeleton" helper that
   inserts a template must-find entry for the author to fill in. */
"use client";

import { useTranslations } from "next-intl";
import { Button, Icon } from "@devdigest/ui";
import { findingSkeleton, parseExpectedOutput, toJsonText } from "../../helpers";
import { s } from "../../styles";

export function ExpectedOutputEditor({
  text,
  onChange,
}: {
  text: string;
  onChange: (v: string) => void;
}) {
  const t = useTranslations("eval.caseEditor");
  const { value, error } = parseExpectedOutput(text);
  const valid = error === null;

  const addSkeleton = () => {
    const current = valid ? (value ?? []) : [];
    onChange(toJsonText([...current, findingSkeleton()]));
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, flex: 1, minHeight: 0 }}>
      <div style={s.expectedHeader}>
        <div style={s.expectedTitleRow}>
          <span style={s.fieldLabel}>{t("expectedOutput")}</span>
          <span style={s.jsonBadge(valid)}>
            <Icon.Check size={11} />
            {valid ? t("validJson") : t("invalidJson")}
          </span>
        </div>
        <Button kind="secondary" size="sm" icon="Plus" onClick={addSkeleton}>
          {t("findingSkeleton")}
        </Button>
      </div>
      <textarea
        value={text}
        onChange={(e) => onChange(e.target.value)}
        spellCheck={false}
        style={s.jsonTextarea}
        aria-invalid={!valid}
      />
      {!valid && error && <span style={s.error}>{error}</span>}
    </div>
  );
}
