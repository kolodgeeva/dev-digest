import type { CSSProperties } from "react";

/** Co-located styles for ConfigureRunView (mockups #2 empty / #3 PR selected). */
export const s = {
  shell: {
    padding: "24px 32px 44px",
    display: "flex",
    flexDirection: "column",
    gap: 24,
    maxWidth: 720,
    margin: "0 auto",
  } satisfies CSSProperties,
  step: { display: "flex", flexDirection: "column", gap: 10 } satisfies CSSProperties,
  stepHeader: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
  } satisfies CSSProperties,
  stepLabel: {
    fontSize: 12.5,
    fontWeight: 600,
    color: "var(--text-secondary)",
    textTransform: "uppercase",
    letterSpacing: "0.02em",
  } satisfies CSSProperties,
  selectAll: {
    background: "none",
    border: "none",
    padding: 0,
    fontSize: 12.5,
    color: "var(--accent)",
    cursor: "pointer",
  } satisfies CSSProperties,
  emptyNote: {
    fontSize: 13,
    color: "var(--text-muted)",
    padding: "16px 14px",
    border: "1px dashed var(--border)",
    borderRadius: 8,
  } satisfies CSSProperties,
  list: { display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
  footer: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    borderTop: "1px solid var(--border)",
    paddingTop: 16,
  } satisfies CSSProperties,
  aggregate: { fontSize: 12.5, color: "var(--text-muted)" } satisfies CSSProperties,
} as const;
