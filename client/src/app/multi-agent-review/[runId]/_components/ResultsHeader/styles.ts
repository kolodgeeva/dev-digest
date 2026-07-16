import type { CSSProperties } from "react";

/** Co-located styles for ResultsHeader (mockups #4/#5). */
export const s = {
  root: {
    display: "flex",
    flexDirection: "column",
    gap: 10,
    padding: "20px 32px 16px",
    borderBottom: "1px solid var(--border)",
  } satisfies CSSProperties,
  topRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
  } satisfies CSSProperties,
  title: { fontSize: 18, fontWeight: 700, color: "var(--text-primary)" } satisfies CSSProperties,
  actions: { display: "flex", alignItems: "center", gap: 10 } satisfies CSSProperties,
  toggleGroup: {
    display: "flex",
    border: "1px solid var(--border-strong)",
    borderRadius: 7,
    overflow: "hidden",
  } satisfies CSSProperties,
  toggleBtn: (active: boolean): CSSProperties => ({
    fontSize: 12.5,
    fontWeight: 600,
    padding: "6px 12px",
    border: "none",
    background: active ? "var(--accent)" : "var(--bg-elevated)",
    color: active ? "#fff" : "var(--text-secondary)",
    cursor: "pointer",
  }),
  summary: { fontSize: 13, color: "var(--text-secondary)" } satisfies CSSProperties,
} as const;
