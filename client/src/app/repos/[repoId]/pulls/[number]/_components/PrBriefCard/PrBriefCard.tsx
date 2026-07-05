/* PrBriefCard — renders the Why+Risk Brief on the PR Overview tab (SPEC-02).
   Shows: colored-dot + risk-level verdict headline, findings·blockers meta below it,
   icon-only regenerate button (top-right of card), PR SCORE ring, what+why prose,
   cost/token readout, concrete risks with severity + clickable ref links, and a stale
   indicator when the stored head_sha ≠ the PR's current head.
   REVIEW FOCUS is intentionally NOT rendered here — it lives as a standalone section
   below the Intent+Blast grid in OverviewTab (see ReviewFocusSection component).
   All LLM text rendered as plain React text nodes (AC-22); links built from grounded
   repo-relative refs only — no dangerouslySetInnerHTML, no javascript: URLs. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Skeleton, Button, SectionLabel, Icon, CircularScore } from "@devdigest/ui";
import { usePrRuns } from "@/lib/hooks/reviews";
import { formatCost } from "@/lib/format-cost";
import { useBrief, useRecomputeBrief } from "../../_lib/useBrief";
import { buildRefHref, refLabel } from "../../_lib/briefHelpers";
import { RISK_LEVEL_COLOR, s } from "./styles";

interface PrBriefCardProps {
  prId: string | null | undefined;
  /** The PR's current head SHA — used to detect a stale brief (AC-25). */
  headSha?: string | null;
  /** owner/repo — used to build GitHub blob deep-links for ref anchors (AC-22). */
  repoFullName?: string | null;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Format a token count as e.g. "8.2K", "1.3K" or "850". */
function formatTokens(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

// ── Component ─────────────────────────────────────────────────────────────────

export function PrBriefCard({ prId, headSha, repoFullName }: PrBriefCardProps) {
  const t = useTranslations("brief");
  const { data: briefRecord, isLoading } = useBrief(prId);
  const recompute = useRecomputeBrief(prId);

  // Display-only review-run data — the brief LLM call never produces these.
  const { data: prRuns } = usePrRuns(prId);
  const latestRun = prRuns?.[0] ?? null;
  const hasReviewRun = latestRun != null;
  const score = latestRun?.score ?? null;
  const blockersCount = latestRun?.blockers ?? null;
  const findingsCount = latestRun?.findings_count ?? null;

  // Single-flight: button disabled while isPending (AC-19).
  const isPending = recompute.isPending;

  const brief = briefRecord?.brief ?? null;
  const storedHeadSha = briefRecord?.head_sha ?? null;
  // Stale when both shas are known and differ (AC-25). Never auto-recompute.
  const isStale =
    brief != null && headSha != null && storedHeadSha != null && storedHeadSha !== headSha;

  const cost = briefRecord?.cost ?? null;
  const costReadout =
    cost != null
      ? `${formatCost(cost.usd)} · ${formatTokens(cost.tokens_in)}→${formatTokens(cost.tokens_out)}`
      : null;

  const risks = brief?.risks ?? [];
  const riskLevel = brief?.risk_level ?? null;
  const levelMeta = riskLevel ? RISK_LEVEL_COLOR[riskLevel] : null;

  // Skeleton only on initial fetch; during recompute the old brief stays visible
  // and the icon-only refresh button shows its own loading spinner (better UX).
  const showSkeleton = isLoading;

  return (
    <section>
      <SectionLabel icon="FileText">
        {t("briefCard.title")}
      </SectionLabel>

      <div style={s.card}>
        {showSkeleton ? (
          <div style={s.skeletonGroup}>
            <Skeleton height={22} width="55%" />
            <Skeleton height={14} width="90%" />
            <Skeleton height={14} width="75%" />
            <Skeleton height={14} width="60%" />
          </div>
        ) : !brief ? (
          /* Empty / generate state (AC-21) */
          <div style={s.empty}>
            <p style={s.emptyText}>{t("briefCard.empty")}</p>
            <p style={s.emptyHint}>{t("briefCard.emptyHint")}</p>
          </div>
        ) : (
          <>
            {/* Headline row: [dot + verdict + meta] left | [refresh icon + score] right */}
            <div style={s.headerRow}>
              <div style={s.headlineLeft}>
                {/* Coloured dot + verdict label */}
                {levelMeta && riskLevel && (
                  <div style={s.verdictRow}>
                    <span style={s.riskDot(levelMeta.c)} />
                    <span style={s.riskLabel(levelMeta.c)}>
                      {t(`briefCard.riskLevel.${riskLevel}`)}
                    </span>
                  </div>
                )}
                {/* Findings · blockers below the verdict (from review run, not brief) */}
                {hasReviewRun && (findingsCount != null || blockersCount != null) && (
                  <span style={s.metaText}>
                    {findingsCount != null
                      ? t("briefCard.findings", { count: findingsCount })
                      : ""}
                    {blockersCount != null && blockersCount > 0
                      ? t("briefCard.blockers", { count: blockersCount })
                      : ""}
                  </span>
                )}
                {/* Stale indicator (AC-25) — never auto-recompute */}
                {isStale && (
                  <span style={s.staleIndicator}>
                    <Icon.AlertTriangle size={12} />
                    {t("briefCard.stale")}
                  </span>
                )}
              </div>

              {/* Right: icon-only regenerate button + PR SCORE ring (AC-24) */}
              <div style={s.rightActions}>
                <Button
                  kind="ghost"
                  size="sm"
                  icon="RefreshCw"
                  loading={isPending}
                  disabled={!prId || isPending}
                  onClick={() => {
                    if (!isPending) recompute.mutate();
                  }}
                />
                {score != null && (
                  <div style={s.scoreBlock}>
                    <CircularScore score={score} size={44} stroke={4} />
                    <span style={s.scoreLabel}>{t("briefCard.prScore")}</span>
                  </div>
                )}
              </div>
            </div>

            {/* What + why prose (AC-15) — plain React text nodes, no innerHTML */}
            <div style={s.prose}>
              <p style={s.proseText}>{brief.what}</p>
              <p style={s.proseText}>{brief.why}</p>
            </div>

            {/* Cost / token readout (AC-20) */}
            {costReadout && <span style={s.costReadout}>{costReadout}</span>}

            {/* Risks rendered inside the card (AC-18) */}
            {risks.length > 0 && (
              <div style={s.section}>
                <div style={s.sectionHeader}>
                  <span style={s.sectionTitle}>{t("briefCard.risksTitle")}</span>
                </div>
                <ul style={s.riskList}>
                  {risks.map((risk, i) => (
                    <li key={i} style={s.riskItem}>
                      <div style={s.riskRow}>
                        <span style={s.severityBadge(risk.severity)}>
                          {t(`briefCard.severity.${risk.severity}`)}
                        </span>
                        <a
                          href={buildRefHref(risk.ref, repoFullName, headSha)}
                          style={s.refLink}
                          rel="noopener noreferrer"
                          target="_blank"
                          title={refLabel(risk.ref)}
                        >
                          {refLabel(risk.ref)}
                        </a>
                        <span style={s.riskTitle}>{risk.title}</span>
                      </div>
                      {risk.explanation ? (
                        <p style={s.riskExplanation}>{risk.explanation}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}

        {/* Generate button shown in empty state (also shown via top-right icon once brief exists) */}
        {!brief && !showSkeleton && (
          <div>
            <Button
              kind="primary"
              size="sm"
              icon="Zap"
              loading={isPending}
              disabled={!prId || isPending}
              onClick={() => {
                if (!isPending) recompute.mutate();
              }}
            >
              {isPending ? t("briefCard.generating") : t("briefCard.generate")}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
