/* Pure helpers for the Evals tab — no I/O, no hooks (colocation-first). */
import { ExpectedFinding, type EvalRunRecord } from "@devdigest/shared";

/** Coerce a persisted `expected_output` (possibly a LEGACY single-region
 *  `EvalExpectation` union — SPEC-03 EC-14) into the canonical array shape,
 *  purely for display. The authoritative normalize shim lives server-side
 *  (`eval/helpers.ts`, Slice A); this mirrors its rule for the case list. */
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

/** The most recent run per case, from the flat chronological history
 *  (there is no per-case "latest run" endpoint). */
export function latestRunByCase(records: EvalRunRecord[]): Map<string, EvalRunRecord> {
  const map = new Map<string, EvalRunRecord>();
  for (const r of records) {
    const existing = map.get(r.case_id);
    if (!existing || r.ran_at > existing.ran_at) map.set(r.case_id, r);
  }
  return map;
}

/** Best-effort "produced" count for a case's last run — `actual_output` is
 *  `unknown` (jsonb); when it's the produced-findings array, its length is
 *  the count, otherwise fall back to a pass/fail-implied count. */
export function actualCount(record: EvalRunRecord, expectedCount: number): number {
  if (Array.isArray(record.actual_output)) return record.actual_output.length;
  if (record.status === "pass") return expectedCount;
  return 0;
}

export function formatPct(value: number): string {
  return `${Math.round(value * 100)}%`;
}
