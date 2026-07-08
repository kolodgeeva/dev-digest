/* CompareView — two-run side-by-side comparison (SPEC-03 AC-20/AC-23): fetches
   `GET .../eval-runs/compare?a=&b=` for the two selected batch ids and renders
   each metric aligned with an up/down/flat direction indicator for the delta
   (b − a). Self-contained (owns its own query), mirroring how the sibling
   tabs (SkillsTab/ContextTab) each own their own data fetching. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Icon, Skeleton, ErrorState } from "@devdigest/ui";
import { useCompareEval } from "@/lib/hooks/eval";
import { formatPct, metricDirection, type MetricDirection } from "../../helpers";
import { s } from "../../styles";

const METRICS = [
  { key: "recall", labelKey: "evals.metrics.recall" },
  { key: "precision", labelKey: "evals.metrics.precision" },
  { key: "citation_accuracy", labelKey: "evals.metrics.citation" },
] as const;

function DirectionBadge({ dir }: { dir: MetricDirection }) {
  const Icn = dir === "up" ? Icon.TrendingUp : dir === "down" ? Icon.TrendingDown : Icon.Dot;
  return (
    <span style={s.direction(dir)}>
      <Icn size={13} />
    </span>
  );
}

export function CompareView({
  agentId,
  runA,
  runB,
}: {
  agentId: string;
  runA: string;
  runB: string;
}) {
  const t = useTranslations("agents");
  const compare = useCompareEval(agentId, runA, runB);

  if (compare.isLoading) return <Skeleton height={90} />;
  if (compare.isError || !compare.data) {
    return <ErrorState body={t("evals.compareError")} onRetry={() => compare.refetch()} />;
  }

  const { a, b, delta } = compare.data;

  return (
    <div style={s.compareGrid}>
      <span />
      <span style={s.compareLabel}>{t("evals.compareA", { version: a.agent_version_id ?? "—" })}</span>
      <span style={s.compareLabel}>{t("evals.compareB", { version: b.agent_version_id ?? "—" })}</span>
      <span />
      {METRICS.map((m) => {
        const d = delta[m.key];
        return (
          <React.Fragment key={m.key}>
            <span style={s.compareLabel}>{t(m.labelKey)}</span>
            <span style={s.compareValue}>{formatPct(a[m.key])}</span>
            <span style={s.compareValue}>{formatPct(b[m.key])}</span>
            <DirectionBadge dir={metricDirection(d)} />
          </React.Fragment>
        );
      })}
    </div>
  );
}
