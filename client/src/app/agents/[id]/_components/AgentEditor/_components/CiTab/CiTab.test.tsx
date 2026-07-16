import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { Agent } from "@devdigest/shared";
import agentsMessages from "../../../../../../../../messages/en/agents.json";
import ciMessages from "../../../../../../../../messages/en/ci.json";
import { ToastProvider } from "@/lib/toast";

/**
 * CiTab is a thin TanStack-Query orchestrator over `@/lib/hooks/ci` +
 * `@/lib/hooks/agents` — mock at that boundary (matching EvalsTab.test.tsx),
 * not the component under test or its pure helpers.
 */
const hooks = vi.hoisted(() => ({
  useAgentCi: vi.fn(),
  useRefreshCi: vi.fn(),
  useExportCi: vi.fn(() => ({ mutate: vi.fn(), isPending: false, data: undefined })),
}));
vi.mock("@/lib/hooks/ci", () => hooks);

const updateMutate = vi.fn();
vi.mock("@/lib/hooks/agents", () => ({
  useUpdateAgent: () => ({ mutate: updateMutate, isPending: false }),
}));

import { CiTab } from "./CiTab";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const AGENT: Agent = {
  id: "ag1",
  name: "Security Reviewer",
  description: "",
  provider: "openrouter",
  model: "anthropic/claude-3.5-sonnet",
  system_prompt: "Review carefully.",
  output_schema: null,
  strategy: "single-pass",
  ci_fail_on: "critical",
  repo_intel: true,
  enabled: true,
  version: 1,
  context_docs: [],
};

function renderTab() {
  return render(
    <NextIntlClientProvider locale="en" messages={{ agents: agentsMessages, ci: ciMessages }}>
      <ToastProvider>
        <CiTab agent={AGENT} />
      </ToastProvider>
    </NextIntlClientProvider>,
  );
}

describe("CiTab (SPEC-04, AC-23/AC-29)", () => {
  it("lists installations + run history, and changing 'Fail CI on' persists via the agent-update mutation (AC-23)", async () => {
    hooks.useAgentCi.mockReturnValue({
      isError: false,
      isLoading: false,
      data: {
        installations: [
          { id: "inst1", agent_id: "ag1", repo: "acme/payments-api", target_type: "gha", installed_at: "2026-07-01T00:00:00Z" },
        ],
        runs: [
          {
            id: "run1",
            ci_installation_id: "inst1",
            pr_number: 42,
            ran_at: "2026-07-10T00:00:00Z",
            status: "succeeded",
            findings_count: 2,
            cost_usd: 0.015,
            github_url: "https://github.com/acme/payments-api/actions/runs/1",
            source: "ci",
            agent: "Security Reviewer",
            duration_s: 4.2,
          },
        ],
      },
      refetch: vi.fn(),
    });
    hooks.useRefreshCi.mockReturnValue({ mutate: vi.fn(), isPending: false });

    const user = userEvent.setup();
    renderTab();

    // Installation row (AC-29).
    expect(screen.getByText("acme/payments-api")).toBeInTheDocument();
    expect(screen.getByText("Active in 1 repo")).toBeInTheDocument();

    // Run history row (AC-29).
    expect(screen.getByText("#42")).toBeInTheDocument();
    expect(screen.getByText("Succeeded")).toBeInTheDocument();

    // "Fail CI on" — changing the selector persists via useUpdateAgent (AC-23).
    const select = screen.getByDisplayValue("Block on critical (recommended)");
    await user.selectOptions(select, "any");
    expect(updateMutate).toHaveBeenCalledWith({ id: "ag1", patch: { ci_fail_on: "any" } });
  });

  it("shows the empty state and 'Add to CI' opens the wizard when there are no installations (AC-1)", async () => {
    hooks.useAgentCi.mockReturnValue({
      isError: false,
      isLoading: false,
      data: { installations: [], runs: [] },
      refetch: vi.fn(),
    });
    hooks.useRefreshCi.mockReturnValue({ mutate: vi.fn(), isPending: false });

    const user = userEvent.setup();
    renderTab();

    expect(screen.getByText(/Not deployed to CI yet/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "+ Add to CI" }));
    // The Export Wizard opens on the Target step (AC-1).
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("GitHub Actions")).toBeInTheDocument();
  });
});
