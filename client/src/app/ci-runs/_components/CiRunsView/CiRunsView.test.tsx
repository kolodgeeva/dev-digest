import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { CiRun } from "@devdigest/shared";
import ciMessages from "../../../../../messages/en/ci.json";
import shellMessages from "../../../../../messages/en/shell.json";

/** CiRunsView is a thin TanStack-Query orchestrator — mock at the hook
 *  boundary, matching EvalDashboardView's pattern. */
const hooks = vi.hoisted(() => ({
  useCiRuns: vi.fn(),
  useRefreshCi: vi.fn(),
}));
vi.mock("@/lib/hooks/ci", () => hooks);
vi.mock("@/lib/hooks/agents", () => ({ useAgents: () => ({ data: [] }) }));
// AppShell (sidebar/command-palette/theming chrome) is not the subject under
// test and pulls in app-wide providers (repo context, routing, shortcuts) —
// mock it to a passthrough, matching "mock at the boundary" for a component
// that isn't the one being tested.
vi.mock("@/components/app-shell", () => ({ AppShell: ({ children }: { children: import("react").ReactNode }) => children }));

import { CiRunsView } from "./CiRunsView";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const RUNS: CiRun[] = [
  {
    id: "run1",
    ci_installation_id: "inst1",
    pr_number: 42,
    ran_at: "2026-07-10T00:00:00.000Z",
    status: "succeeded",
    findings_count: 2,
    cost_usd: 0.015,
    github_url: "https://github.com/acme/payments-api/actions/runs/1",
    source: "ci",
    agent: "Security Reviewer",
    duration_s: 4.2,
  },
];

function renderView() {
  return render(
    <NextIntlClientProvider locale="en" messages={{ ci: ciMessages, shell: shellMessages }}>
      <CiRunsView />
    </NextIntlClientProvider>,
  );
}

describe("CiRunsView (SPEC-04, AC-28/AC-30/AC-30a)", () => {
  it("renders the ingested runs table (PR, agent, status, findings, cost, duration, Actions link) and Refresh is manual-only", async () => {
    hooks.useCiRuns.mockReturnValue({ isError: false, isLoading: false, data: RUNS, refetch: vi.fn() });
    const refresh = vi.fn();
    hooks.useRefreshCi.mockReturnValue({ mutate: refresh, isPending: false });

    const user = userEvent.setup();
    renderView();

    expect(screen.getByText("#42")).toBeInTheDocument();
    expect(screen.getByText("Security Reviewer")).toBeInTheDocument();
    expect(screen.getByText("Succeeded")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(screen.getByText("$0.015")).toBeInTheDocument();
    expect(screen.getByText("4s")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View" })).toHaveAttribute(
      "href",
      "https://github.com/acme/payments-api/actions/runs/1",
    );

    // Refresh is a click-driven mutation — never called on mount/render.
    expect(refresh).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Refresh" }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("shows the empty state when there are no ingested runs", () => {
    hooks.useCiRuns.mockReturnValue({ isError: false, isLoading: false, data: [], refetch: vi.fn() });
    hooks.useRefreshCi.mockReturnValue({ mutate: vi.fn(), isPending: false });

    renderView();
    expect(screen.getByText("No CI runs yet")).toBeInTheDocument();
  });
});
