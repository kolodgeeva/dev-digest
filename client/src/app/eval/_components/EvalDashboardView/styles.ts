import type { CSSProperties } from "react";

/** Co-located styles for the Eval Dashboard (`05-target-eval-dashboard.png`). */
export const s = {
  shell: { padding: "28px 32px", maxWidth: 1200, display: "flex", flexDirection: "column", gap: 28 } satisfies CSSProperties,
  header: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 } satisfies CSSProperties,
  h1: { fontSize: 22, fontWeight: 700 } satisfies CSSProperties,
  subtitle: { fontSize: 13.5, color: "var(--text-secondary)", marginTop: 4 } satisfies CSSProperties,
  section: { display: "flex", flexDirection: "column", gap: 12 } satisfies CSSProperties,
  h2: { fontSize: 13, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 0.3 } satisfies CSSProperties,
  hint: { fontSize: 13, color: "var(--text-muted)" } satisfies CSSProperties,

  agentList: { display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
  agentRow: {
    display: "flex",
    alignItems: "center",
    gap: 20,
    padding: "14px 16px",
    borderRadius: 9,
    border: "1px solid var(--border)",
    background: "var(--bg-elevated)",
    cursor: "pointer",
  } satisfies CSSProperties,
  agentMain: { flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 } satisfies CSSProperties,
  agentName: { fontSize: 15, fontWeight: 600 } satisfies CSSProperties,
  agentModel: { fontSize: 12, color: "var(--text-muted)" } satisfies CSSProperties,
  metricCol: { display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2, minWidth: 66 } satisfies CSSProperties,
  metricLabel: { fontSize: 10.5, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 0.2 } satisfies CSSProperties,
  metricValue: (color: string): CSSProperties => ({ fontSize: 16, fontWeight: 700, color }),

  table: { display: "flex", flexDirection: "column", gap: 4, border: "1px solid var(--border)", borderRadius: 9, overflow: "hidden" } satisfies CSSProperties,
  tableRow: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr 1.1fr 0.6fr 0.5fr 0.5fr 0.5fr 0.5fr",
    alignItems: "center",
    gap: 12,
    padding: "10px 14px",
    fontSize: 13,
    borderTop: "1px solid var(--border)",
  } satisfies CSSProperties,
  tableHeaderRow: {
    display: "grid",
    gridTemplateColumns: "1fr 1fr 1.1fr 0.6fr 0.5fr 0.5fr 0.5fr 0.5fr",
    gap: 12,
    padding: "8px 14px",
    fontSize: 11,
    fontWeight: 600,
    color: "var(--text-muted)",
    textTransform: "uppercase",
    background: "var(--bg-elevated)",
  } satisfies CSSProperties,
} as const;
