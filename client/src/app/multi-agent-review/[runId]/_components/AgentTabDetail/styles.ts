import type { CSSProperties } from "react";

/** Co-located styles for AgentTabDetail (Tabs+detail mode, mockup #5). */
export const s = {
  toolbar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    padding: "10px 0",
  } satisfies CSSProperties,
  meta: { fontSize: 12.5, color: "var(--text-muted)" } satisfies CSSProperties,
  traceLink: {
    background: "none",
    border: "none",
    padding: 0,
    fontSize: 12.5,
    color: "var(--accent)",
    cursor: "pointer",
  } satisfies CSSProperties,
  body: {
    display: "flex",
    flexDirection: "column",
    gap: 10,
    padding: "6px 0 16px",
  } satisfies CSSProperties,
} as const;
