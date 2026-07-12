import type { EvalCase, EvalRunRecord, FindingRecord } from "@devdigest/shared";
import type { EvalOwner } from "@/lib/hooks/eval";

/** How the modal was opened (SPEC-03 AC-35) — drives pre-fill + which Input
 *  tabs are editable. */
export type EvalCaseModalMode =
  | { kind: "from-finding"; finding: FindingRecord }
  | { kind: "edit"; evalCase: EvalCase }
  | { kind: "new" };

export interface EvalCaseModalProps {
  owner: EvalOwner;
  /** Display label for the modal subtitle (agent/skill name), e.g. "Security Reviewer". */
  ownerLabel?: string;
  mode: EvalCaseModalMode;
  /** The case's most recent run, if any — renders the inline last-run status
   *  line (AC-34). Omitted for a case that has never run / doesn't exist yet. */
  lastRun?: EvalRunRecord | null;
  onClose: () => void;
  /** Fires once after a successful Save (before `onClose`) — lets a caller
   *  (e.g. `FindingCard`) reflect a "done" state without re-deriving it from
   *  mutation internals it doesn't own. */
  onSaved?: (evalCase: EvalCase) => void;
}
