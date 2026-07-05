/* ContextDocRow — one selectable row in the Project Context file list (left
   pane). Path + folder-type badge + compact meta (tokens · used-by-N); clicking
   selects the document for the detail/preview pane on the right. */
"use client";

import { useTranslations } from "next-intl";
import { Badge, Icon } from "@devdigest/ui";
import type { ContextDocument } from "@devdigest/shared";
import { s } from "./styles";

export const FOLDER_COLOR: Record<ContextDocument["folderType"], string> = {
  specs: "var(--accent-text)",
  docs: "var(--text-secondary)",
  insights: "var(--warn)",
};

export function ContextDocRow({
  doc,
  selected,
  onSelect,
}: {
  doc: ContextDocument;
  selected: boolean;
  onSelect: () => void;
}) {
  const t = useTranslations("projectContext");
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      style={{ ...s.row, ...(selected ? s.rowSelected : {}) }}
    >
      <Icon.FileText
        size={15}
        style={{ color: selected ? "var(--accent)" : "var(--text-muted)", flexShrink: 0 }}
      />
      <div style={s.main}>
        <div style={s.pathRow}>
          <span className="mono" style={s.path}>
            {doc.path}
          </span>
          <Badge color={FOLDER_COLOR[doc.folderType]}>{t(`folderType.${doc.folderType}`)}</Badge>
        </div>
        <div style={s.meta}>
          <span>{t("row.tokens", { count: doc.tokens })}</span>
          <span style={s.dot}>·</span>
          <span>{t("row.usedBy", { count: doc.usedByAgents })}</span>
        </div>
      </div>
    </button>
  );
}
