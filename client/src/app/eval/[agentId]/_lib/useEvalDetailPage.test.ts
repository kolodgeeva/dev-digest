import { describe, it, expect, afterEach, vi } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";
import type { EvalDashboard, EvalRunRecord } from "@devdigest/shared";

vi.mock("next/navigation", () => ({ useParams: () => ({ agentId: "ag1" }) }));

const evalHooks = vi.hoisted(() => ({ useAgentEvalDashboard: vi.fn() }));
vi.mock("@/lib/hooks/eval", () => evalHooks);

const agentsHooks = vi.hoisted(() => ({ useAgent: vi.fn() }));
vi.mock("@/lib/hooks/agents", () => agentsHooks);

import { useEvalDetailPage } from "./useEvalDetailPage";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const HISTORY: EvalRunRecord[] = [
  {
    id: "r1",
    case_id: "c1",
    case_name: "Case One",
    batch_id: "b6",
    ran_at: "2026-05-27T16:40:00.000Z",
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
    batch_id: "b7",
    ran_at: "2026-05-29T09:14:00.000Z",
    actual_output: null,
    status: "pass",
    recall: 1,
    precision: 1,
    citation_accuracy: 1,
    duration_ms: 12,
    cost_usd: 0.002,
  },
];

const DASHBOARD: EvalDashboard = {
  owner_kind: "agent",
  owner_id: "ag1",
  cases_total: 20,
  current: { recall: 0.82, precision: 0.91, citation_accuracy: 0.95, traces_passed: 17, traces_total: 20, cost_usd: 0.23 },
  delta: { recall: 0.04, precision: -0.02, citation_accuracy: 0.01 },
  trend: [
    { ran_at: "2026-05-27T16:40:00.000Z", recall: 0.78, precision: 0.93, citation_accuracy: 0.94, pass_rate: 0.8, cost_usd: 0.21 },
    { ran_at: "2026-05-29T09:14:00.000Z", recall: 0.82, precision: 0.91, citation_accuracy: 0.95, pass_rate: 0.85, cost_usd: 0.23 },
  ],
  recent_runs: HISTORY,
  alert: null,
};

describe("useEvalDetailPage (SPEC-03 AC-37 — runs-table selection for Compare)", () => {
  it("derives one row per batch (newest first) and selects at most two run ids, dropping the oldest selection on a third pick", () => {
    agentsHooks.useAgent.mockReturnValue({ data: { id: "ag1", name: "Security Reviewer", model: "gpt-4.1" } });
    evalHooks.useAgentEvalDashboard.mockReturnValue({ data: DASHBOARD, isLoading: false, isError: false });

    const { result } = renderHook(() => useEvalDetailPage());

    expect(result.current.rows.map((r) => r.batchId)).toEqual(["b7", "b6"]); // newest first
    expect(result.current.selected).toEqual([]);

    act(() => result.current.toggleSelect("b6"));
    act(() => result.current.toggleSelect("b7"));
    expect(result.current.selected).toEqual(["b6", "b7"]);

    // A third selection drops the oldest pick, keeping exactly two (AC-37).
    act(() => result.current.toggleSelect("b5"));
    expect(result.current.selected).toEqual(["b7", "b5"]);

    // Re-clicking an already-selected id deselects it.
    act(() => result.current.toggleSelect("b5"));
    expect(result.current.selected).toEqual(["b7"]);
  });
});
