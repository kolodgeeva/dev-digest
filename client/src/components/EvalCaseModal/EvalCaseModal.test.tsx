import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { EvalCase, EvalRunRecord, FindingRecord } from "@devdigest/shared";
import evalMessages from "../../../messages/en/eval.json";

/** Thin TanStack-Query orchestrator over `@/lib/hooks/eval` — mock at that
 *  boundary (established pattern), not the component under test. */
const hooks = vi.hoisted(() => ({
  useCreateEvalCase: vi.fn(),
  useCreateEvalCaseManual: vi.fn(),
  useEditEvalCase: vi.fn(),
  useRunSingleCaseEval: vi.fn(),
}));
vi.mock("@/lib/hooks/eval", () => hooks);

import { EvalCaseModal } from "./EvalCaseModal";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const FINDING: FindingRecord = {
  id: "f1",
  severity: "CRITICAL",
  category: "security",
  title: "Hardcoded Stripe secret key",
  file: "src/config.ts",
  start_line: 12,
  end_line: 12,
  rationale: "A live key is committed.",
  suggestion: null,
  confidence: 0.9,
  kind: "finding",
  trifecta_components: null,
  evidence: null,
  review_id: "r1",
  accepted_at: "2026-07-01T00:00:00Z",
  dismissed_at: null,
};

const CASE: EvalCase = {
  id: "c1",
  owner_kind: "agent",
  owner_id: "ag1",
  name: "stripe-key-leak",
  input_diff: "--- a/src/config.ts\n+++ b/src/config.ts",
  input_files: ["src/config.ts"],
  input_meta: { title: "Add Stripe integration", body: "Wire up payments." },
  expected_output: [{ file: "src/config.ts", start_line: 12 }],
  notes: null,
};

const LAST_RUN: EvalRunRecord = {
  id: "r1",
  case_id: "c1",
  case_name: "stripe-key-leak",
  batch_id: null,
  ran_at: "2026-07-10T00:00:00.000Z",
  actual_output: null,
  status: "pass",
  recall: 1,
  precision: 1,
  citation_accuracy: 1,
  duration_ms: 1800,
  cost_usd: 0.02,
};

function renderModal(ui: React.ReactElement) {
  return render(<NextIntlClientProvider locale="en" messages={{ eval: evalMessages }}>{ui}</NextIntlClientProvider>);
}

function setupHooks() {
  hooks.useCreateEvalCase.mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue(CASE), isPending: false });
  hooks.useCreateEvalCaseManual.mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue(CASE), isPending: false });
  hooks.useEditEvalCase.mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue(CASE), isPending: false });
  hooks.useRunSingleCaseEval.mockReturnValue({
    mutateAsync: vi.fn().mockResolvedValue({ run_id: "r2", case_id: "c1", result: { recall: 1, precision: 1, citation_accuracy: 1, traces_passed: 1, traces_total: 1, duration_ms: 500, cost_usd: 0.001, per_trace: [] } }),
    isPending: false,
  });
}

describe("EvalCaseModal (SPEC-03 AC-34/35)", () => {
  it("renders Name, Input tabs, Expected-output editor, Run-on-save, and Cancel/Run case/Save — empty when opened via 'New eval case'", () => {
    setupHooks();
    renderModal(<EvalCaseModal owner={{ kind: "agent", id: "ag1" }} mode={{ kind: "new" }} onClose={vi.fn()} />);

    expect(screen.getByPlaceholderText("stripe-key-leak")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Diff" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Files" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "PR meta" })).toBeInTheDocument();
    expect(screen.getByText("valid JSON")).toBeInTheDocument(); // empty [] is valid
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "true"); // Run on save defaults on
    expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
    // No case id yet — Run case is disabled until the case is saved.
    expect(screen.getByRole("button", { name: "Run case" })).toBeDisabled();
    // Name is required — Save disabled until filled.
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("pre-fills Name + a single-entry Expected output from an accepted finding, with a read-only Input (AC-1/AC-35)", () => {
    setupHooks();
    renderModal(
      <EvalCaseModal
        owner={{ kind: "agent", id: "ag1" }}
        ownerLabel="Security Reviewer"
        mode={{ kind: "from-finding", finding: FINDING }}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByDisplayValue("Hardcoded Stripe secret key")).toBeInTheDocument();
    expect(screen.getByText(/Security Reviewer/)).toBeInTheDocument();
    expect(screen.getByText("valid JSON")).toBeInTheDocument();
    // The frozen diff isn't known client-side yet — a read-only hint is shown instead.
    expect(screen.getByText(/Captured automatically from this finding/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("Run on save: Save creates the case from the finding, persists the (possibly edited) name/expected output, then runs it (AC-29/30)", async () => {
    setupHooks();
    const user = userEvent.setup();
    const onClose = vi.fn();
    renderModal(
      <EvalCaseModal
        owner={{ kind: "agent", id: "ag1" }}
        mode={{ kind: "from-finding", finding: FINDING }}
        onClose={onClose}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(hooks.useCreateEvalCase().mutateAsync).toHaveBeenCalledWith({ owner: { kind: "agent", id: "ag1" }, findingId: "f1" });
    expect(hooks.useEditEvalCase().mutateAsync).toHaveBeenCalledWith(
      expect.objectContaining({ owner: { kind: "agent", id: "ag1" }, caseId: "c1" }),
    );
    expect(hooks.useRunSingleCaseEval().mutateAsync).toHaveBeenCalledWith({ owner: { kind: "agent", id: "ag1" }, caseId: "c1" });
    expect(onClose).toHaveBeenCalled();
  });

  it("Run on save OFF: Save persists only, without triggering a run", async () => {
    setupHooks();
    const user = userEvent.setup();
    renderModal(<EvalCaseModal owner={{ kind: "agent", id: "ag1" }} mode={{ kind: "edit", evalCase: CASE }} onClose={vi.fn()} />);

    await user.click(screen.getByRole("switch")); // toggle Run on save off
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(hooks.useEditEvalCase().mutateAsync).toHaveBeenCalled();
    expect(hooks.useRunSingleCaseEval().mutateAsync).not.toHaveBeenCalled();
  });

  it("shows the inline last-run status line for an existing case and enables Run case", () => {
    setupHooks();
    renderModal(
      <EvalCaseModal owner={{ kind: "agent", id: "ag1" }} mode={{ kind: "edit", evalCase: CASE }} lastRun={LAST_RUN} onClose={vi.fn()} />,
    );

    expect(screen.getByText(/Last run passed/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run case" })).toBeEnabled();
  });
});
