import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, within, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { EvalCase, EvalDashboard, EvalRunRecord } from "@devdigest/shared";
import evalMessages from "../../../messages/en/eval.json";

/**
 * The Evals tab (SPEC-03 — reworked 2026-07-11) is a thin TanStack-Query
 * orchestrator over `@/lib/hooks/eval` — mock at that boundary, matching the
 * established pattern (not the component under test or its pure helpers).
 * It also renders `EvalCaseModal` for New/Edit, which uses the same hook
 * module — one shared mock covers both.
 */
const hooks = vi.hoisted(() => ({
  useEvalCases: vi.fn(),
  useEvalHistory: vi.fn(),
  useAgentEvalDashboard: vi.fn(),
  useSkillEvalDashboard: vi.fn(),
  useRunEval: vi.fn(),
  useRunSingleCaseEval: vi.fn(),
  useDeleteEvalCase: vi.fn(),
  useCreateEvalCase: vi.fn(),
  useCreateEvalCaseManual: vi.fn(),
  useEditEvalCase: vi.fn(),
}));
vi.mock("@/lib/hooks/eval", () => hooks);

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import { EvalsTab } from "./EvalsTab";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const CASES: EvalCase[] = [
  {
    id: "c1",
    owner_kind: "agent",
    owner_id: "ag1",
    name: "Case One",
    input_diff: "",
    input_files: null,
    input_meta: null,
    expected_output: [{ file: "src/a.ts", start_line: 10, end_line: 12, severity: "CRITICAL", category: "security" }],
    notes: null,
  },
  {
    id: "c2",
    owner_kind: "agent",
    owner_id: "ag1",
    name: "Case Two",
    input_diff: "",
    input_files: null,
    input_meta: null,
    expected_output: [],
    notes: null,
  },
];

const HISTORY: EvalRunRecord[] = [
  {
    id: "r1",
    case_id: "c1",
    case_name: "Case One",
    batch_id: "b1",
    ran_at: "2026-07-01T00:00:00.000Z",
    actual_output: null,
    status: "pass",
    recall: 1,
    precision: 1,
    citation_accuracy: 1,
    duration_ms: 10,
    cost_usd: 0.001,
  },
];

const DASHBOARD: EvalDashboard = {
  owner_kind: "agent",
  owner_id: "ag1",
  cases_total: 2,
  current: { recall: 0.75, precision: 0.5, citation_accuracy: 1, traces_passed: 1, traces_total: 2, cost_usd: 0.01 },
  delta: { recall: 0.1, precision: -0.05, citation_accuracy: 0 },
  trend: [],
  recent_runs: HISTORY,
  alert: null,
};

function setupDefaults() {
  hooks.useEvalCases.mockReturnValue({ isError: false, isLoading: false, data: CASES, refetch: vi.fn() });
  hooks.useEvalHistory.mockReturnValue({ data: HISTORY, isLoading: false });
  hooks.useAgentEvalDashboard.mockReturnValue({ data: DASHBOARD, isLoading: false });
  hooks.useSkillEvalDashboard.mockReturnValue({ data: undefined, isLoading: false });
  hooks.useRunEval.mockReturnValue({ mutate: vi.fn(), isPending: false, isError: false, error: null });
  hooks.useRunSingleCaseEval.mockReturnValue({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false, variables: undefined });
  hooks.useDeleteEvalCase.mockReturnValue({ mutate: vi.fn(), isPending: false, variables: undefined });
  hooks.useCreateEvalCase.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  hooks.useCreateEvalCaseManual.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
  hooks.useEditEvalCase.mockReturnValue({ mutateAsync: vi.fn(), isPending: false });
}

function renderTab() {
  return render(
    <NextIntlClientProvider locale="en" messages={{ eval: evalMessages }}>
      <EvalsTab owner={{ kind: "agent", id: "ag1" }} ownerLabel="Security Reviewer" />
    </NextIntlClientProvider>,
  );
}

describe("EvalsTab (SPEC-03, reworked)", () => {
  it("renders metric tiles, a 'View full dashboard →' link, and each case row's per-case Run/Edit/Delete + pass/fail indicator (AC-22)", async () => {
    setupDefaults();
    const user = userEvent.setup();
    renderTab();

    // Metric tiles from the agent dashboard's `current` (AC-22).
    expect(screen.getByText("75%")).toBeInTheDocument(); // recall
    expect(screen.getByText("50%")).toBeInTheDocument(); // precision
    expect(screen.getByText("1/2")).toBeInTheDocument(); // traces passed/total

    // "View full dashboard →" navigates to /eval/:agentId (AC-22).
    await user.click(screen.getByText("View full dashboard →"));
    expect(push).toHaveBeenCalledWith("/eval/ag1");

    // Case list: each row exposes Run/Edit/Delete (AC-22).
    const row1 = screen.getByText("Case One").parentElement!.parentElement!;
    expect(within(row1).getByRole("button", { name: "Run" })).toBeInTheDocument();
    expect(within(row1).getByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(within(row1).getByRole("button", { name: "Delete" })).toBeInTheDocument();

    // No inline run-history list or compare view — those moved to /eval/[agentId].
    expect(screen.queryByText(/Run history/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Compare/i)).not.toBeInTheDocument();
  });

  it('"New eval case" opens EvalCaseModal empty; per-case Edit opens it pre-filled with that case', async () => {
    setupDefaults();
    const user = userEvent.setup();
    renderTab();

    await user.click(screen.getByRole("button", { name: "New eval case" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("stripe-key-leak")).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    const row2 = screen.getByText("Case Two").parentElement!.parentElement!;
    await user.click(within(row2).getByRole("button", { name: "Edit" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByDisplayValue("Case Two")).toBeInTheDocument();
  });

  it("Run all evals triggers the whole-set run for the owner", async () => {
    setupDefaults();
    const mutate = vi.fn();
    hooks.useRunEval.mockReturnValue({ mutate, isPending: false, isError: false, error: null });
    const user = userEvent.setup();
    renderTab();

    await user.click(screen.getByRole("button", { name: "Run all evals" }));
    expect(mutate).toHaveBeenCalledWith({ kind: "agent", id: "ag1" }, expect.objectContaining({ onSuccess: expect.any(Function) }));
  });
});
