/* Pure helpers for EvalCaseModal — no I/O, no hooks (colocation-first). */
import { ExpectedFinding, type FindingRecord } from "@devdigest/shared";

/** Parse the Expected-output editor's raw text into `ExpectedFinding[]`
 *  (SPEC-03 Contracts §1). `[]` is valid ("expect zero findings" — AC-2). */
export function parseExpectedOutput(text: string): { value: ExpectedFinding[] | null; error: string | null } {
  let parsed: unknown;
  try {
    parsed = text.trim() === "" ? [] : JSON.parse(text);
  } catch {
    return { value: null, error: "invalid JSON" };
  }
  const result = ExpectedFinding.array().safeParse(parsed);
  if (!result.success) return { value: null, error: "does not match ExpectedFinding[]" };
  return { value: result.data, error: null };
}

/** Promotion-from-a-finding → array (AC-1/AC-2): accepted → single-entry
 *  must-find array; dismissed → empty (expect-zero) array. */
export function deriveExpectedFromFinding(f: FindingRecord): ExpectedFinding[] {
  if (f.dismissed_at) return [];
  return [
    {
      file: f.file,
      start_line: f.start_line,
      end_line: f.end_line,
      severity: f.severity,
      category: f.category,
      title: f.title,
    },
  ];
}

/** A fresh must-find template entry inserted by the "Finding skeleton" helper. */
export function findingSkeleton(): ExpectedFinding {
  return { file: "", start_line: 1, severity: "WARNING", category: "bug", title: "" };
}

/** Pretty-print a value for the JSON-editor textareas (Expected output /
 *  Files / PR meta in "new"-case authoring). */
export function toJsonText(value: unknown): string {
  return JSON.stringify(value ?? [], null, 2);
}

/** Loosely parse free-form JSON (Files/PR meta tabs) — `undefined` when blank
 *  (field omitted), `null` sentinel when invalid (caller surfaces an error). */
export function parseJsonLoose(text: string): { value: unknown; ok: boolean } {
  if (text.trim() === "") return { value: undefined, ok: true };
  try {
    return { value: JSON.parse(text), ok: true };
  } catch {
    return { value: undefined, ok: false };
  }
}

/** Coerce a persisted `expected_output` (possibly a LEGACY single-region
 *  `EvalExpectation` union — SPEC-03 EC-14) into the canonical array shape,
 *  purely for pre-filling the editor. The authoritative normalize shim lives
 *  server-side (`eval/helpers.ts`, Slice A) — this mirrors its rule so an
 *  old case opens as valid, editable JSON instead of a parse error. */
export function normalizeExpectedOutput(raw: unknown): ExpectedFinding[] {
  if (Array.isArray(raw)) {
    const parsed = ExpectedFinding.array().safeParse(raw);
    return parsed.success ? parsed.data : [];
  }
  if (raw && typeof raw === "object" && "type" in (raw as Record<string, unknown>)) {
    const obj = raw as { type?: string; file?: string; start_line?: number; end_line?: number };
    if (obj.type === "must_find" && obj.file && obj.start_line != null) {
      return [{ file: obj.file, start_line: obj.start_line, end_line: obj.end_line }];
    }
    if (obj.type === "must_not_flag") return [];
  }
  return [];
}

/** `input_meta` is `unknown` (jsonb) — this modal treats it as `{ title, body }`
 *  (a simulated PR's metadata). Anything else reads back as blank fields. */
export function metaFromInput(raw: unknown): { title: string; body: string } {
  if (raw && typeof raw === "object") {
    const obj = raw as { title?: unknown; body?: unknown };
    return {
      title: typeof obj.title === "string" ? obj.title : "",
      body: typeof obj.body === "string" ? obj.body : "",
    };
  }
  return { title: "", body: "" };
}
