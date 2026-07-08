import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { Agent, EvalCase, EvalRun, EvalRunCompare, EvalRunRecord } from "@devdigest/shared";
import messages from "../../../../../../../../messages/en/agents.json";
import { metricDirection } from "./helpers";

/**
 * The Evals tab is a thin TanStack-Query orchestrator over `@/lib/hooks/eval`
 * (SPEC-03) — mock at that boundary (the data-hook layer), matching the
 * established pattern in `AgentEditor.test.tsx` (which mocks
 * `@/lib/hooks/agents`), not the component under test or its pure helpers.
 */
const hooks = vi.hoisted(() => ({
  useEvalCases: vi.fn(),
  useEvalHistory: vi.fn(),
  useRunEval: vi.fn(),
  useDeleteEvalCase: vi.fn(),
  useCompareEval: vi.fn(),
}));
vi.mock("@/lib/hooks/eval", () => hooks);

import { EvalsTab } from "./EvalsTab";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const AGENT: Agent = {
  id: "ag1",
  name: "Security Reviewer",
  description: "Flags secrets and injection",
  provider: "openai",
  model: "gpt-4.1",
  system_prompt: "You are a security reviewer.",
  output_schema: null,
  strategy: "single-pass",
  ci_fail_on: "critical",
  repo_intel: true,
  enabled: true,
  version: 1,
  context_docs: [],
};

const CASES: EvalCase[] = [
  {
    id: "c1",
    owner_kind: "agent",
    owner_id: "ag1",
    name: "Case One",
    input_diff: "",
    input_files: null,
    input_meta: null,
    expected_output: { type: "must_find", file: "src/a.ts", start_line: 10, end_line: 12 },
    notes: null,
  },
];

/** Two batches (grouped client-side by `groupRunsByBatch`): b1 all-pass, b2 all-fail. */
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
  {
    id: "r2",
    case_id: "c1",
    case_name: "Case One",
    batch_id: "b2",
    ran_at: "2026-07-02T00:00:00.000Z",
    actual_output: null,
    status: "fail",
    recall: 0,
    precision: 1,
    citation_accuracy: 1,
    duration_ms: 12,
    cost_usd: 0.002,
  },
];

const RUN_FIXTURE: EvalRun = {
  recall: 0.75,
  precision: 0.5,
  citation_accuracy: 1,
  traces_passed: 3,
  traces_total: 4,
  duration_ms: 100,
  cost_usd: 0.01,
  per_trace: [],
  traces_errored: 0,
  agent_version_id: "1",
};

const COMPARE_FIXTURE: EvalRunCompare = {
  a: {
    recall: 0.5,
    precision: 0.9,
    citation_accuracy: 0.8,
    traces_passed: 2,
    traces_total: 4,
    duration_ms: 50,
    cost_usd: 0.001,
    per_trace: [],
    traces_errored: 0,
    agent_version_id: "1",
  },
  b: {
    recall: 0.65,
    precision: 0.55,
    citation_accuracy: 0.95,
    traces_passed: 3,
    traces_total: 4,
    duration_ms: 60,
    cost_usd: 0.002,
    per_trace: [],
    traces_errored: 0,
    agent_version_id: "2",
  },
  delta: { recall: 0.15, precision: -0.35, citation_accuracy: 0.15 },
};

function renderTab() {
  return render(
    <NextIntlClientProvider locale="en" messages={{ agents: messages }}>
      <EvalsTab agent={AGENT} />
    </NextIntlClientProvider>,
  );
}

describe("EvalsTab", () => {
  it("renders the case list, and Run produces the latest run's metric tiles + grouped run history (AC-22)", async () => {
    const user = userEvent.setup();
    const mutate = vi.fn((_agentId: string, opts?: { onSuccess?: (r: EvalRun) => void }) => {
      opts?.onSuccess?.(RUN_FIXTURE);
    });
    hooks.useEvalCases.mockReturnValue({ isError: false, isLoading: false, data: CASES, refetch: vi.fn() });
    hooks.useEvalHistory.mockReturnValue({ data: HISTORY, isLoading: false });
    hooks.useRunEval.mockReturnValue({ mutate, isPending: false, isError: false, error: null });
    hooks.useDeleteEvalCase.mockReturnValue({ mutate: vi.fn(), isPending: false, variables: undefined });
    hooks.useCompareEval.mockReturnValue({ isLoading: false, isError: false, data: undefined, refetch: vi.fn() });

    renderTab();

    // 1. Case list: name · expectation badge · origin file:line (AC-5 surfaced in the UI).
    expect(screen.getByText("Case One")).toBeInTheDocument();
    expect(screen.getByText("must find")).toBeInTheDocument();
    expect(screen.getByText("src/a.ts:10")).toBeInTheDocument();

    // 3. Run history, grouped per batch (b1 = 1/1 passed, b2 = 0/1 passed).
    expect(screen.getByRole("button", { name: /1\/1 passed/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /0\/1 passed/ })).toBeInTheDocument();

    // 2. Run → latest-run metric tiles.
    await user.click(screen.getByRole("button", { name: "Run" }));
    expect(mutate).toHaveBeenCalledWith("ag1", expect.objectContaining({ onSuccess: expect.any(Function) }));

    expect(screen.getByText("75%")).toBeInTheDocument(); // recall
    expect(screen.getByText("50%")).toBeInTheDocument(); // precision
    expect(screen.getByText("3/4")).toBeInTheDocument(); // traces_passed/traces_total
    expect(screen.getByText("$0.010")).toBeInTheDocument(); // cost
  });

  it("selecting two runs renders a side-by-side compare with both runs' values aligned per metric (AC-23)", async () => {
    const user = userEvent.setup();
    hooks.useEvalCases.mockReturnValue({ isError: false, isLoading: false, data: CASES, refetch: vi.fn() });
    hooks.useEvalHistory.mockReturnValue({ data: HISTORY, isLoading: false });
    hooks.useRunEval.mockReturnValue({ mutate: vi.fn(), isPending: false, isError: false, error: null });
    hooks.useDeleteEvalCase.mockReturnValue({ mutate: vi.fn(), isPending: false, variables: undefined });
    hooks.useCompareEval.mockReturnValue({ isLoading: false, isError: false, data: COMPARE_FIXTURE, refetch: vi.fn() });

    renderTab();

    // No compare picked yet → CompareView isn't mounted (no compare hook call).
    expect(hooks.useCompareEval).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /1\/1 passed/ })); // batch b1
    await user.click(screen.getByRole("button", { name: /0\/1 passed/ })); // batch b2

    expect(hooks.useCompareEval).toHaveBeenCalledWith("ag1", "b1", "b2");
    expect(screen.getByText("Run A (v1)")).toBeInTheDocument();
    expect(screen.getByText("Run B (v2)")).toBeInTheDocument();

    // Each metric renders BOTH runs' values, aligned side by side.
    expect(screen.getByText("50%")).toBeInTheDocument(); // a.recall
    expect(screen.getByText("65%")).toBeInTheDocument(); // b.recall
    expect(screen.getByText("90%")).toBeInTheDocument(); // a.precision
    expect(screen.getByText("55%")).toBeInTheDocument(); // b.precision
    expect(screen.getByText("80%")).toBeInTheDocument(); // a.citation_accuracy
    expect(screen.getByText("95%")).toBeInTheDocument(); // b.citation_accuracy
  });
});

describe("metricDirection — up/down/flat classification backing the compare view's direction badge (AC-23)", () => {
  it("classifies a positive delta as up, a negative delta as down, and a near-zero delta as flat", () => {
    expect(metricDirection(0.15)).toBe("up"); // e.g. recall improved after a prompt fix
    expect(metricDirection(-0.35)).toBe("down"); // e.g. precision dropped after a broken prompt (US-7)
    expect(metricDirection(0)).toBe("flat");
    expect(metricDirection(0.0005)).toBe("flat"); // below the epsilon — noise, not a real change
  });
});
