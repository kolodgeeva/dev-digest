import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NextIntlClientProvider } from "next-intl";
import type { FindingRecord } from "@devdigest/shared";
import messages from "../../../../../../../../messages/en/prReview.json";
import { FindingCard } from "./FindingCard";

afterEach(cleanup);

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
    <NextIntlClientProvider locale="en" messages={{ prReview: messages }}>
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

describe("FindingCard — '→ eval case' action (SPEC-03 AC-21)", () => {
  it("is hidden while the finding has neither been accepted nor dismissed", () => {
    renderWithIntl(
      <FindingCard f={FINDING} defaultExpanded onAction={() => {}} onCreateEvalCase={vi.fn()} />,
    );
    expect(screen.queryByRole("button", { name: "→ eval case" })).not.toBeInTheDocument();
  });

  it("is hidden once accepted/dismissed if the caller passes no handler (no owning agent)", () => {
    const accepted: FindingRecord = { ...FINDING, accepted_at: "2026-07-01T00:00:00Z" };
    renderWithIntl(<FindingCard f={accepted} defaultExpanded onAction={() => {}} />);
    expect(screen.queryByRole("button", { name: "→ eval case" })).not.toBeInTheDocument();
  });

  it("appears once accepted, promotes the finding on click, and reflects success", async () => {
    const user = userEvent.setup();
    const onCreateEvalCase = vi.fn();
    const accepted: FindingRecord = { ...FINDING, accepted_at: "2026-07-01T00:00:00Z" };

    const { rerender } = render(
      <NextIntlClientProvider locale="en" messages={{ prReview: messages }}>
        <FindingCard
          f={accepted}
          defaultExpanded
          onAction={() => {}}
          onCreateEvalCase={onCreateEvalCase}
          evalCasePending={false}
          evalCaseDone={false}
        />
      </NextIntlClientProvider>,
    );

    const button = screen.getByRole("button", { name: "→ eval case" });
    expect(button).toBeEnabled();
    await user.click(button);
    expect(onCreateEvalCase).toHaveBeenCalledTimes(1);

    // The parent's mutation succeeds → re-renders with evalCaseDone=true.
    rerender(
      <NextIntlClientProvider locale="en" messages={{ prReview: messages }}>
        <FindingCard
          f={accepted}
          defaultExpanded
          onAction={() => {}}
          onCreateEvalCase={onCreateEvalCase}
          evalCasePending={false}
          evalCaseDone
        />
      </NextIntlClientProvider>,
    );

    const doneButton = screen.getByRole("button", { name: "Added to eval set" });
    expect(doneButton).toBeDisabled();
    expect(screen.queryByRole("button", { name: "→ eval case" })).not.toBeInTheDocument();
  });

  it("also appears once dismissed (not just accepted)", () => {
    const dismissed: FindingRecord = { ...FINDING, dismissed_at: "2026-07-01T00:00:00Z" };
    renderWithIntl(
      <FindingCard f={dismissed} defaultExpanded onAction={() => {}} onCreateEvalCase={vi.fn()} />,
    );
    expect(screen.getByRole("button", { name: "→ eval case" })).toBeInTheDocument();
  });
});
