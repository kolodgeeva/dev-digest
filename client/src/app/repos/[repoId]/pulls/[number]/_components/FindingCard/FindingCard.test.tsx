import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { FindingRecord } from "@devdigest/shared";
import prReviewMessages from "../../../../../../../../messages/en/prReview.json";
import evalMessages from "../../../../../../../../messages/en/eval.json";
import { FindingCard } from "./FindingCard";

/* EvalCaseModal (rendered when the "→ eval case" action opens, AC-21) calls
   the eval hooks directly — mock at that boundary, matching the established
   pattern (EvalsTab.test.tsx / FindingsPanel.test.tsx mock `@/lib/hooks/eval`,
   not the modal itself). */
const evalHooks = vi.hoisted(() => ({
  useCreateEvalCase: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useCreateEvalCaseManual: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useEditEvalCase: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useRunSingleCaseEval: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
}));
vi.mock("@/lib/hooks/eval", () => evalHooks);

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
  start_line: 11,
  end_line: 11,
  rationale: "A **live** Stripe key is committed in source.",
  suggestion: "Move the key to an environment variable.",
  confidence: 0.95,
  kind: "finding",
  trifecta_components: null,
  evidence: null,
  review_id: "r1",
  accepted_at: null,
  dismissed_at: null,
};

function renderWithIntl(ui: React.ReactElement) {
  return render(
    <NextIntlClientProvider locale="en" messages={{ prReview: prReviewMessages, eval: evalMessages }}>
      {ui}
    </NextIntlClientProvider>,
  );
}

describe("FindingCard (smoke, both themes)", () => {
  (["dark", "light"] as const).forEach((theme) => {
    it(`renders severity + file:line + rationale in ${theme}`, () => {
      renderWithIntl(
        <div data-theme={theme}>
          <FindingCard f={FINDING} defaultExpanded onAction={() => {}} />
        </div>,
      );
      expect(screen.getByText("Hardcoded Stripe secret key")).toBeInTheDocument();
      expect(screen.getByText("src/config.ts:11")).toBeInTheDocument();
      // category label is shown alongside the severity badge
      expect(screen.getByText("security")).toBeInTheDocument();
    });
  });

  it("fires accept/dismiss actions", () => {
    const onAction = vi.fn();
    renderWithIntl(<FindingCard f={FINDING} defaultExpanded onAction={onAction} />);
    fireEvent.click(screen.getByText("Accept"));
    expect(onAction).toHaveBeenCalledWith("accept");
    fireEvent.click(screen.getByText("Dismiss"));
    expect(onAction).toHaveBeenCalledWith("dismiss");
  });
});

describe("FindingCard — '→ eval case' action (SPEC-03 AC-21, revised: opens EvalCaseModal)", () => {
  it("is hidden while the finding has neither been accepted nor dismissed", () => {
    renderWithIntl(<FindingCard f={FINDING} defaultExpanded onAction={() => {}} agentId="ag1" />);
    expect(screen.queryByRole("button", { name: "→ eval case" })).not.toBeInTheDocument();
  });

  it("is hidden once accepted/dismissed if the caller passes neither an agentId nor a legacy handler", () => {
    const accepted: FindingRecord = { ...FINDING, accepted_at: "2026-07-01T00:00:00Z" };
    renderWithIntl(<FindingCard f={accepted} defaultExpanded onAction={() => {}} />);
    expect(screen.queryByRole("button", { name: "→ eval case" })).not.toBeInTheDocument();
  });

  it("appears once accepted, and opens EvalCaseModal pre-filled from the finding on click (no direct create)", async () => {
    const user = userEvent.setup();
    const onCreateEvalCase = vi.fn();
    const accepted: FindingRecord = { ...FINDING, accepted_at: "2026-07-01T00:00:00Z" };

    renderWithIntl(
      <FindingCard
        f={accepted}
        defaultExpanded
        onAction={() => {}}
        onCreateEvalCase={onCreateEvalCase}
        agentId="ag1"
        agentName="Security Reviewer"
      />,
    );

    const button = screen.getByRole("button", { name: "→ eval case" });
    expect(button).toBeEnabled();
    await user.click(button);

    // Opens the modal instead of calling the legacy direct-create handler.
    expect(onCreateEvalCase).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    // Pre-filled Name from the finding's title (AC-35).
    expect(screen.getByDisplayValue("Hardcoded Stripe secret key")).toBeInTheDocument();
  });

  it("also appears once dismissed (not just accepted)", () => {
    const dismissed: FindingRecord = { ...FINDING, dismissed_at: "2026-07-01T00:00:00Z" };
    renderWithIntl(<FindingCard f={dismissed} defaultExpanded onAction={() => {}} agentId="ag1" />);
    expect(screen.getByRole("button", { name: "→ eval case" })).toBeInTheDocument();
  });

  it("falls back to the legacy direct-create handler when no agentId is available", async () => {
    const user = userEvent.setup();
    const onCreateEvalCase = vi.fn();
    const accepted: FindingRecord = { ...FINDING, accepted_at: "2026-07-01T00:00:00Z" };

    renderWithIntl(
      <FindingCard f={accepted} defaultExpanded onAction={() => {}} onCreateEvalCase={onCreateEvalCase} />,
    );

    await user.click(screen.getByRole("button", { name: "→ eval case" }));
    expect(onCreateEvalCase).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
