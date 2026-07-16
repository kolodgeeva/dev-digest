/* ResultsHeader — Multi-Agent Review · #<pr> · N selected agents · parallel
   (mockups #4/#5): Columns/Tabs+detail toggle (aria-pressed), a completion
   summary, and — while ≥1 member is still running — a "Cancel all" control. */
"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import { routes } from "@/lib/routes";
import type { ViewMode } from "../../_lib/useMultiAgentResultsPage";
import { s } from "./styles";

export function ResultsHeader({
  prNumber,
  agentCount,
  completionLabel,
  view,
  onSetView,
  anyRunning,
  onCancelAll,
  cancelling,
}: {
  prNumber?: number | null;
  agentCount: number;
  completionLabel: string;
  view: ViewMode;
  onSetView: (v: ViewMode) => void;
  anyRunning: boolean;
  onCancelAll: () => void;
  cancelling: boolean;
}) {
  const t = useTranslations("multiAgentReview");
  const router = useRouter();

  return (
    <div style={s.root}>
      <div style={s.topRow}>
        <div style={s.title}>
          {t("results.title")}
          {prNumber != null ? ` · #${prNumber}` : ""} · {t("results.agentCount", { count: agentCount })} ·{" "}
          {t("configure.parallelFanOut")}
        </div>
        <div style={s.actions}>
          {anyRunning && (
            <Button kind="danger" size="sm" icon="XCircle" loading={cancelling} onClick={onCancelAll}>
              {t("results.cancelAll")}
            </Button>
          )}
          <Button
            kind="secondary"
            size="sm"
            icon="Plus"
            onClick={() => router.push(routes.multiAgentReviewNew())}
          >
            {t("results.newRun")}
          </Button>
          <div style={s.toggleGroup}>
            <button
              type="button"
              aria-pressed={view === "columns"}
              style={s.toggleBtn(view === "columns")}
              onClick={() => onSetView("columns")}
            >
              {t("results.viewColumns")}
            </button>
            <button
              type="button"
              aria-pressed={view === "tabs"}
              style={s.toggleBtn(view === "tabs")}
              onClick={() => onSetView("tabs")}
            >
              {t("results.viewTabs")}
            </button>
          </div>
        </div>
      </div>
      <div style={s.summary} aria-live="polite" aria-atomic="true">
        {completionLabel}
      </div>
    </div>
  );
}
