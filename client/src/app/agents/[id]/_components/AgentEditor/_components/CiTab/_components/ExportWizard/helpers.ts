import type { CiExportInputBody, CiFile } from "@devdigest/shared";
import type { WizardState } from "./types";

/** PR triggers offered in the Configure step (AC-15/16). `opened` +
 *  `synchronize` are checked by default; `reopened` is not. */
export const TRIGGER_KEYS = ["opened", "synchronize", "reopened"] as const;
export const DEFAULT_TRIGGERS: string[] = ["opened", "synchronize"];

export function toggleTrigger(triggers: string[], key: string): string[] {
  return triggers.includes(key) ? triggers.filter((k) => k !== key) : [...triggers, key];
}

/** Map wizard state to the export-ci request body. `action` is overridable
 *  (the Preview step always previews with `action: "files"` regardless of
 *  the Install step's final choice). */
export function buildExportInput(
  state: WizardState,
  overrides: Partial<Pick<CiExportInputBody, "action">> = {},
): CiExportInputBody {
  return {
    repo: state.repo,
    target: "gha",
    action: overrides.action ?? state.action,
    post_as: state.postAs,
    triggers: state.triggers,
    base: state.base,
  };
}

/** Client-side zip of the generated files (Install step's "Copy files as a
 *  zip" path, AC-21/US-5) — no server round trip beyond the export call that
 *  already returned `files[]`. */
export async function downloadFilesAsZip(files: CiFile[], filename: string): Promise<void> {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  for (const f of files) zip.file(f.path, f.contents);
  const blob = await zip.generateAsync({ type: "blob" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
