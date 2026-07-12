import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { EvalRunCompare } from "@devdigest/shared";
import evalMessages from "../../../../../../../../messages/en/eval.json";

const hooks = vi.hoisted(() => ({ useCompareEval: vi.fn() }));
vi.mock("@/lib/hooks/eval", () => hooks);

import { CompareRunsModal } from "./CompareRunsModal";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const COMPARE: EvalRunCompare = {
  a: {
    recall: 0.78,
    precision: 0.93,
    citation_accuracy: 0.94,
    traces_passed: 16,
    traces_total: 20,
    duration_ms: 100,
    cost_usd: 0.21,
    per_trace: [],
    traces_errored: 0,
    agent_version_id: "6",
  },
  b: {
    recall: 0.82,
    precision: 0.91,
    citation_accuracy: 0.95,
    traces_passed: 17,
    traces_total: 20,
    duration_ms: 110,
    cost_usd: 0.23,
    per_trace: [],
    traces_errored: 0,
    agent_version_id: "7",
  },
  delta: { recall: 0.04, precision: -0.02, citation_accuracy: 0.01 },
};

function renderModal() {
  return render(
    <NextIntlClientProvider locale="en" messages={{ eval: evalMessages }}>
      <CompareRunsModal owner={{ kind: "agent", id: "ag1" }} runA="b6" runB="b7" onClose={vi.fn()} />
    </NextIntlClientProvider>,
  );
}

describe("CompareRunsModal (SPEC-03 AC-20/AC-37 — deltas + cost ONLY, no prompt diff / Promote)", () => {
  it("renders per-metric before→after values with an up/down direction badge, and the cost delta", () => {
    hooks.useCompareEval.mockReturnValue({ isLoading: false, isError: false, data: COMPARE, refetch: vi.fn() });
    renderModal();

    expect(screen.getByText("Compare runs · 6 → 7")).toBeInTheDocument();
    // recall improved (up), precision dropped (down) — both directions rendered.
    expect(screen.getByText("78%")).toBeInTheDocument();
    expect(screen.getByText("82%")).toBeInTheDocument();
    expect(screen.getByText("+4pt")).toBeInTheDocument();
    expect(screen.getByText("93%")).toBeInTheDocument();
    expect(screen.getByText("91%")).toBeInTheDocument();
    expect(screen.getByText("-2pt")).toBeInTheDocument();
    // Cost shown before → after, no direction badge required for cost.
    expect(screen.getByText("$0.210")).toBeInTheDocument();
    expect(screen.getByText("$0.230")).toBeInTheDocument();
  });

  it("never renders a system-prompt diff or a Promote action (firm Non-goal, unlike the design screenshot)", () => {
    hooks.useCompareEval.mockReturnValue({ isLoading: false, isError: false, data: COMPARE, refetch: vi.fn() });
    renderModal();

    expect(screen.queryByText(/prompt diff/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/system prompt/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /promote/i })).not.toBeInTheDocument();
  });
});
