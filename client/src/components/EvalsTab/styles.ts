import type { CSSProperties } from "react";

/** Co-located styles for the agent editor's Evals tab (SPEC-03 — reworked,
    `08-target-agenteditor-evalstab.png`). */
export const s = {
  wrap: { maxWidth: 980, display: "flex", flexDirection: "column", gap: 28 } satisfies CSSProperties,
  section: { display: "flex", flexDirection: "column", gap: 10 } satisfies CSSProperties,
  header: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 } satisfies CSSProperties,
  headerLeft: { display: "flex", alignItems: "baseline", gap: 12 } satisfies CSSProperties,
  headerActions: { display: "flex", alignItems: "center", gap: 8 } satisfies CSSProperties,
  h2: { fontSize: 16, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 } satisfies CSSProperties,
  count: { fontSize: 13, color: "var(--text-secondary)" } satisfies CSSProperties,
  hint: { fontSize: 13, color: "var(--text-muted)", lineHeight: 1.45 } satisfies CSSProperties,
  viewDashboardLink: {
    fontSize: 13,
    color: "var(--accent)",
    background: "none",
    border: "none",
    cursor: "pointer",
    padding: 0,
  } satisfies CSSProperties,

  caseList: { display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
  caseRow: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    padding: "10px 12px",
    borderRadius: 8,
    border: "1px solid var(--border)",
    background: "var(--bg-elevated)",
  } satisfies CSSProperties,
  caseStatusIcon: (status: "pass" | "fail" | "errored" | "never"): CSSProperties => ({
    color:
      status === "pass" ? "var(--ok)" : status === "fail" ? "var(--crit)" : status === "errored" ? "var(--warn)" : "var(--text-muted)",
    flexShrink: 0,
  }),
  caseMain: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 } satisfies CSSProperties,
  caseName: { fontSize: 14, fontWeight: 600 } satisfies CSSProperties,
  caseSubtitle: { fontSize: 12, color: "var(--text-muted)" } satisfies CSSProperties,
  caseBadge: (empty: boolean): CSSProperties => ({
    fontSize: 11,
    fontWeight: 600,
    padding: "1px 7px",
    borderRadius: 4,
    color: empty ? "var(--text-secondary)" : "var(--accent-text)",
    background: empty ? "var(--bg-hover)" : "var(--accent-bg)",
    whiteSpace: "nowrap",
    flexShrink: 0,
  }),
  caseActions: { display: "flex", alignItems: "center", gap: 2, flexShrink: 0 } satisfies CSSProperties,

  runRow: { display: "flex", alignItems: "center", gap: 12 } satisfies CSSProperties,

  tiles: { display: "flex", gap: 10, flexWrap: "wrap" } satisfies CSSProperties,
  tile: {
    flex: "1 1 120px",
    padding: "12px 14px",
    borderRadius: 8,
    border: "1px solid var(--border)",
    background: "var(--bg-elevated)",
  } satisfies CSSProperties,
  tileLabel: { fontSize: 11, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 0.3 } satisfies CSSProperties,
  tileValue: { fontSize: 20, fontWeight: 700, marginTop: 2 } satisfies CSSProperties,
} as const;
