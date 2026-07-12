import type { CSSProperties } from "react";

export const s = {
  tabBody: { paddingTop: 14 } satisfies CSSProperties,
  readOnlyBlock: {
    whiteSpace: "pre-wrap",
    fontFamily: "var(--font-mono, monospace)",
    fontSize: 12.5,
    lineHeight: 1.55,
    padding: "12px 14px",
    borderRadius: 8,
    border: "1px solid var(--border)",
    background: "var(--bg-elevated)",
    color: "var(--text-secondary)",
    minHeight: 220,
    margin: 0,
  } satisfies CSSProperties,
  metaFields: { display: "flex", flexDirection: "column", gap: 16 } satisfies CSSProperties,
  metaLabel: { fontSize: 12, fontWeight: 600, color: "var(--text-muted)", marginBottom: 6 } satisfies CSSProperties,
  metaReadOnly: {
    fontSize: 13.5,
    color: "var(--text-secondary)",
    padding: "10px 12px",
    borderRadius: 7,
    border: "1px solid var(--border)",
    background: "var(--bg-elevated)",
  } satisfies CSSProperties,
} as const;
