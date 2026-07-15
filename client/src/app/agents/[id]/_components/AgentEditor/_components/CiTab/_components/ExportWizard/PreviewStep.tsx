"use client";

import { useTranslations } from "next-intl";
import { Skeleton } from "@devdigest/ui";
import type { CiFile } from "@devdigest/shared";
import { s } from "./styles";

/** Preview step (screenshot 2, AC-4/AC-6): left = generated file list, right
 *  = the selected file's contents; only the workflow file carries the
 *  "editable" pill. */
export function PreviewStep({
  loading,
  files,
  selectedPath,
  onSelect,
}: {
  loading: boolean;
  files: CiFile[];
  selectedPath: string | null;
  onSelect: (path: string) => void;
}) {
  const t = useTranslations("ci.exportWizard");

  if (loading) {
    return (
      <div style={s.previewGrid}>
        <Skeleton height={220} />
        <Skeleton height={280} />
      </div>
    );
  }

  const selected = files.find((f) => f.path === selectedPath) ?? files[0] ?? null;

  return (
    <div style={s.previewGrid}>
      <div>
        <div style={s.fileListLabel}>{t("filesToCreate")}</div>
        <div style={s.fileList}>
          {files.map((f) => (
            <div
              key={f.path}
              role="button"
              tabIndex={0}
              style={s.fileItem(f.path === selected?.path)}
              onClick={() => onSelect(f.path)}
              onKeyDown={(e) => e.key === "Enter" && onSelect(f.path)}
            >
              <span>{f.path}</span>
              {f.editable && <span style={s.editablePill}>{t("editable")}</span>}
            </div>
          ))}
        </div>
      </div>
      <div style={s.codeViewer}>
        <div style={s.codeHeader}>
          <span>{selected?.path ?? ""}</span>
          {selected?.editable && <span style={s.editablePill}>{t("editable")}</span>}
        </div>
        <pre style={s.codeBody}>{selected?.contents ?? ""}</pre>
      </div>
    </div>
  );
}
