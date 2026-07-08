import type { CSSProperties } from "react";

/** Co-located styles for the agent editor's Evals tab. */
export const s = {
  wrap: { maxWidth: 860, display: "flex", flexDirection: "column", gap: 28 } satisfies CSSProperties,
  section: { display: "flex", flexDirection: "column", gap: 10 } satisfies CSSProperties,
  header: { display: "flex", alignItems: "baseline", gap: 12 } satisfies CSSProperties,
  h2: { fontSize: 16, fontWeight: 700, display: "flex", alignItems: "center", gap: 6 } satisfies CSSProperties,
  count: { fontSize: 13, color: "var(--text-secondary)" } satisfies CSSProperties,
  hint: { fontSize: 13, color: "var(--text-muted)", lineHeight: 1.45 } satisfies CSSProperties,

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
  caseName: { fontSize: 14, fontWeight: 600, flex: 1, minWidth: 0 } satisfies CSSProperties,
  caseOrigin: { fontSize: 12, color: "var(--text-muted)" } satisfies CSSProperties,
  deleteButton: (pending: boolean): CSSProperties => ({
    background: "none",
    border: "none",
    cursor: pending ? "not-allowed" : "pointer",
    color: "var(--text-muted)",
    display: "inline-flex",
    padding: 4,
    flexShrink: 0,
  }),
  badge: (kind: "must_find" | "must_not_flag"): CSSProperties => ({
    fontSize: 11,
    fontWeight: 600,
    padding: "1px 7px",
    borderRadius: 4,
    color: kind === "must_find" ? "var(--accent-text)" : "var(--text-secondary)",
    background: kind === "must_find" ? "var(--accent-bg)" : "var(--bg-hover)",
    whiteSpace: "nowrap",
  }),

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

  historyList: { display: "flex", flexDirection: "column", gap: 6 } satisfies CSSProperties,
  historyRow: (selected: boolean): CSSProperties => ({
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "8px 12px",
    borderRadius: 7,
    border: "1px solid " + (selected ? "var(--accent)" : "var(--border)"),
    background: selected ? "var(--accent-bg)" : "var(--bg-elevated)",
    cursor: "pointer",
  }),
  historyWhen: { fontSize: 13, flex: 1 } satisfies CSSProperties,
  historyCounts: { fontSize: 12, color: "var(--text-muted)" } satisfies CSSProperties,

  compareGrid: {
    display: "grid",
    gridTemplateColumns: "1fr auto auto auto",
    gap: "8px 16px",
    alignItems: "center",
  } satisfies CSSProperties,
  compareLabel: { fontSize: 13, color: "var(--text-secondary)" } satisfies CSSProperties,
  compareValue: { fontSize: 14, fontWeight: 600, textAlign: "right" } satisfies CSSProperties,
  direction: (dir: "up" | "down" | "flat"): CSSProperties => ({
    display: "flex",
    alignItems: "center",
    gap: 4,
    fontSize: 12,
    fontWeight: 600,
    color: dir === "up" ? "var(--ok)" : dir === "down" ? "var(--crit)" : "var(--text-muted)",
  }),
} as const;
