import type { CSSProperties } from "react";
import type { RiskLevel } from "@devdigest/shared";

/** Colour mapping for risk_level → CSS variable (mirrors VerdictBanner VERDICT_META). */
export const RISK_LEVEL_COLOR: Record<RiskLevel, { c: string; bg: string }> = {
  approve: { c: "var(--ok)", bg: "var(--ok-bg)" },
  comment: { c: "var(--info)", bg: "var(--info-bg)" },
  request_changes: { c: "var(--crit)", bg: "var(--crit-bg)" },
};

/** Colour for risk severity badge background. */
export const SEVERITY_COLOR: Record<string, string> = {
  high: "var(--crit-bg)",
  medium: "var(--warn-bg)",
  low: "var(--info-bg)",
};
export const SEVERITY_TEXT_COLOR: Record<string, string> = {
  high: "var(--crit)",
  medium: "var(--warn)",
  low: "var(--info)",
};

/** Co-located styles for PrBriefCard. */
export const s = {
  card: {
    border: "1px solid var(--border)",
    borderRadius: 10,
    background: "var(--bg-elevated)",
    padding: "18px 20px",
    display: "flex",
    flexDirection: "column",
    gap: 16,
  } satisfies CSSProperties,

  // ── Headline row ──────────────────────────────────────────────────────────
  headerRow: {
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
  } satisfies CSSProperties,
  headlineLeft: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    gap: 6,
  } satisfies CSSProperties,
  verdictRow: {
    display: "flex",
    alignItems: "center",
    gap: 8,
  } satisfies CSSProperties,
  riskDot: (color: string): CSSProperties => ({
    width: 10,
    height: 10,
    borderRadius: "50%",
    background: color,
    flexShrink: 0,
  }),
  riskLabel: (color: string): CSSProperties => ({
    fontSize: 17,
    fontWeight: 700,
    color,
  }),
  rightActions: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
  } satisfies CSSProperties,
  scoreBlock: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 4,
  } satisfies CSSProperties,
  staleIndicator: {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    fontSize: 12,
    color: "var(--warn)",
    fontStyle: "italic",
  } satisfies CSSProperties,

  // ── Score / meta (review-run display-only) ────────────────────────────────
  metaText: {
    fontSize: 12,
    color: "var(--text-muted)",
    whiteSpace: "nowrap" as const,
  } satisfies CSSProperties,
  scoreLabel: {
    fontSize: 11,
    color: "var(--text-muted)",
    letterSpacing: "0.05em",
    textTransform: "uppercase" as const,
  } satisfies CSSProperties,

  // ── Prose (what + why) ────────────────────────────────────────────────────
  prose: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
  } satisfies CSSProperties,
  proseText: {
    fontSize: 14,
    color: "var(--text-secondary)",
    lineHeight: 1.55,
    margin: 0,
  } satisfies CSSProperties,

  // ── Cost readout ──────────────────────────────────────────────────────────
  costReadout: {
    fontSize: 12,
    color: "var(--text-muted)",
    fontFamily: "var(--font-mono, monospace)",
  } satisfies CSSProperties,

  // ── Focus / risks sections ────────────────────────────────────────────────
  section: {
    display: "flex",
    flexDirection: "column",
    gap: 8,
  } satisfies CSSProperties,
  sectionHeader: {
    display: "flex",
    alignItems: "center",
    gap: 8,
  } satisfies CSSProperties,
  sectionTitle: {
    fontSize: 11,
    fontWeight: 700,
    letterSpacing: "0.07em",
    textTransform: "uppercase" as const,
    color: "var(--text-muted)",
  } satisfies CSSProperties,
  badge: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    minWidth: 20,
    height: 18,
    padding: "0 6px",
    borderRadius: 9,
    background: "var(--accent-bg)",
    color: "var(--accent-text)",
    fontSize: 11,
    fontWeight: 700,
  } satisfies CSSProperties,

  // ── Focus list ────────────────────────────────────────────────────────────
  focusList: {
    listStyle: "none",
    margin: 0,
    padding: 0,
    display: "flex",
    flexDirection: "column",
    gap: 8,
  } satisfies CSSProperties,
  focusItem: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
  } satisfies CSSProperties,
  refLink: {
    fontSize: 12,
    fontFamily: "var(--font-mono, monospace)",
    color: "var(--accent-text)",
    textDecoration: "none",
    overflowWrap: "anywhere" as const,
  } satisfies CSSProperties,
  focusWhy: {
    fontSize: 13,
    color: "var(--text-secondary)",
    lineHeight: 1.4,
    paddingLeft: 2,
  } satisfies CSSProperties,

  // ── Risk list ─────────────────────────────────────────────────────────────
  riskList: {
    listStyle: "none",
    margin: 0,
    padding: 0,
    display: "flex",
    flexDirection: "column",
    gap: 10,
  } satisfies CSSProperties,
  riskItem: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    paddingLeft: 2,
  } satisfies CSSProperties,
  riskRow: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap" as const,
  } satisfies CSSProperties,
  severityBadge: (severity: string): CSSProperties => ({
    display: "inline-flex",
    alignItems: "center",
    padding: "1px 6px",
    borderRadius: 4,
    fontSize: 10,
    fontWeight: 700,
    letterSpacing: "0.07em",
    background: SEVERITY_COLOR[severity] ?? "var(--bg-hover)",
    color: SEVERITY_TEXT_COLOR[severity] ?? "var(--text-muted)",
    flexShrink: 0,
  }),
  riskTitle: {
    fontSize: 13,
    fontWeight: 600,
    color: "var(--text-primary)",
  } satisfies CSSProperties,
  riskExplanation: {
    fontSize: 13,
    color: "var(--text-secondary)",
    lineHeight: 1.45,
    margin: 0,
  } satisfies CSSProperties,

  // ── Empty state ───────────────────────────────────────────────────────────
  empty: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
    padding: "8px 0",
  } satisfies CSSProperties,
  emptyText: {
    fontSize: 13,
    color: "var(--text-muted)",
    fontStyle: "italic",
    margin: 0,
  } satisfies CSSProperties,
  emptyHint: {
    fontSize: 12,
    color: "var(--text-muted)",
    margin: 0,
  } satisfies CSSProperties,

  // ── Skeleton ──────────────────────────────────────────────────────────────
  skeletonGroup: {
    display: "flex",
    flexDirection: "column",
    gap: 10,
  } satisfies CSSProperties,

  noItems: {
    fontSize: 13,
    color: "var(--text-muted)",
    fontStyle: "italic",
    margin: 0,
  } satisfies CSSProperties,
} as const;
