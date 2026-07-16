import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { Agent } from "@devdigest/shared";
import ciMessages from "../../../../../../../../../../messages/en/ci.json";
import { ToastProvider } from "@/lib/toast";

/** ExportWizard is a thin TanStack-Query orchestrator — mock at the hook
 *  boundary (`@/lib/hooks/ci`, `@/lib/hooks`), not the component itself. */
const ciHooks = vi.hoisted(() => ({
  useExportCi: vi.fn(() => ({ mutate: vi.fn(), isPending: false, data: undefined })),
}));
vi.mock("@/lib/hooks/ci", () => ciHooks);

const secretsStatus = vi.hoisted(() => ({ useSecretsStatus: vi.fn() }));
vi.mock("@/lib/hooks", () => secretsStatus);

import { ExportWizard } from "./ExportWizard";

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

function renderWizard() {
  return render(
    <NextIntlClientProvider locale="en" messages={{ ci: ciMessages }}>
      <ToastProvider>
        <ExportWizard agent={AGENT} onClose={() => {}} />
      </ToastProvider>
    </NextIntlClientProvider>,
  );
}

describe("ExportWizard (SPEC-04)", () => {
  it("opens on the Target step with only GitHub Actions selectable (AC-1, AC-2)", () => {
    secretsStatus.useSecretsStatus.mockReturnValue({ data: { openai: false, anthropic: false, openrouter: false, github: false } });
    renderWizard();

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    const ghaCard = screen.getByText("GitHub Actions").closest('[role="radio"]');
    expect(ghaCard).toHaveAttribute("aria-checked", "true");
    expect(ghaCard).toHaveAttribute("aria-disabled", "false");

    for (const label of ["CircleCI", "Jenkins", "Generic CLI"]) {
      const card = screen.getByText(label).closest('[role="radio"]');
      expect(card).toHaveAttribute("aria-disabled", "true");
    }
  });

  it("Configure step: opened+synchronize checked, reopened unchecked by default (AC-15); secrets panel makes NO fetch call (AC-17)", async () => {
    secretsStatus.useSecretsStatus.mockReturnValue({ data: { openai: false, anthropic: false, openrouter: false, github: false } });
    const fetchSpy = vi.spyOn(global, "fetch");
    const user = userEvent.setup();
    renderWizard();

    // Target → fill repo → Continue → Preview → Continue → Configure.
    await user.type(screen.getByPlaceholderText("acme/payments-api"), "acme/payments-api");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));

    const opened = screen.getByRole("checkbox", { name: "opened" });
    const synchronize = screen.getByRole("checkbox", { name: "synchronize" });
    const reopened = screen.getByRole("checkbox", { name: "reopened" });
    expect(opened).toHaveAttribute("aria-checked", "true");
    expect(synchronize).toHaveAttribute("aria-checked", "true");
    expect(reopened).toHaveAttribute("aria-checked", "false");

    // Secrets panel is visible…
    expect(screen.getByText("OPENROUTER_API_KEY")).toBeInTheDocument();
    expect(screen.getByText("GITHUB_TOKEN")).toBeInTheDocument();
    expect(screen.getByText("Not set")).toBeInTheDocument();
    // …and never issued a GitHub call (or any fetch at all — the status
    // panel is backed by a mocked local hook, not a network request).
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
