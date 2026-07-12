/* CompareRunsModal — two-run side-by-side comparison (SPEC-03 AC-20/AC-23/
   AC-37). Design `07-target-compare-runs-modal.png` also shows a system-prompt
   diff and a "Promote v7" action — those are a FIRM Non-goal here: this modal
   renders per-metric deltas + cost ONLY. */
"use client";

import { useTranslations } from "next-intl";
import { Modal, Button, Icon, Skeleton, ErrorState } from "@devdigest/ui";
import { useCompareEval, type EvalOwner } from "@/lib/hooks/eval";
import { formatCost } from "@/lib/format-cost";
import { formatPct, metricDirection, type MetricDirection } from "../../../../../_lib/helpers";
import { s } from "./styles";

function DeltaBadge({ delta }: { delta: number }) {
  const dir: MetricDirection = metricDirection(delta);
  const Icn = dir === "up" ? Icon.TrendingUp : dir === "down" ? Icon.TrendingDown : Icon.Dot;
  return (
    <span style={s.delta(dir)}>
      <Icn size={12} />
      {(delta >= 0 ? "+" : "") + Math.round(delta * 100)}pt
    </span>
  );
}

export function CompareRunsModal({
  owner,
  runA,
  runB,
  onClose,
}: {
  owner: EvalOwner;
  runA: string;
  runB: string;
  onClose: () => void;
}) {
  const t = useTranslations("eval.dashboard");
  const compare = useCompareEval(owner, runA, runB);
  const a = compare.data?.a;
  const b = compare.data?.b;

  return (
    <Modal
      width={720}
      title={t("compareTitle", { a: a?.agent_version_id ?? "A", b: b?.agent_version_id ?? "B" })}
      subtitle={t("compareSubtitle")}
      onClose={onClose}
      footer={
        <Button kind="secondary" onClick={onClose}>
          {t("close")}
        </Button>
      }
    >
      <div style={s.body}>
        {compare.isLoading ? (
          <Skeleton height={110} />
        ) : compare.isError || !compare.data ? (
          <ErrorState body={t("noRuns")} onRetry={() => compare.refetch()} />
        ) : (
          <div style={s.cards}>
            <div style={s.card}>
              <div style={s.cardLabel}>{t("compareMetrics.recall")}</div>
              <div style={s.cardValues}>
                <span style={s.from}>{formatPct(a!.recall)}</span>
                <span>→</span>
                <span style={s.to}>{formatPct(b!.recall)}</span>
              </div>
              <DeltaBadge delta={compare.data.delta.recall} />
            </div>
            <div style={s.card}>
              <div style={s.cardLabel}>{t("compareMetrics.precision")}</div>
              <div style={s.cardValues}>
                <span style={s.from}>{formatPct(a!.precision)}</span>
                <span>→</span>
                <span style={s.to}>{formatPct(b!.precision)}</span>
              </div>
              <DeltaBadge delta={compare.data.delta.precision} />
            </div>
            <div style={s.card}>
              <div style={s.cardLabel}>{t("compareMetrics.citation")}</div>
              <div style={s.cardValues}>
                <span style={s.from}>{formatPct(a!.citation_accuracy)}</span>
                <span>→</span>
                <span style={s.to}>{formatPct(b!.citation_accuracy)}</span>
              </div>
              <DeltaBadge delta={compare.data.delta.citation_accuracy} />
            </div>
            <div style={s.card}>
              <div style={s.cardLabel}>{t("compareMetrics.cost")}</div>
              <div style={s.cardValues}>
                <span style={s.from}>{formatCost(a!.cost_usd)}</span>
                <span>→</span>
                <span style={s.to}>{formatCost(b!.cost_usd)}</span>
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
