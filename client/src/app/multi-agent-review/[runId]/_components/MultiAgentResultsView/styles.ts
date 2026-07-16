import type { CSSProperties } from "react";

/** Co-located styles for MultiAgentResultsView. */
export const s = {
  loading: {
    padding: "28px 32px",
    display: "flex",
    flexDirection: "column",
    gap: 16,
    maxWidth: 1080,
    margin: "0 auto",
  } satisfies CSSProperties,
  body: {
    padding: "20px 32px 44px",
    display: "flex",
    flexDirection: "column",
    gap: 24,
    maxWidth: 1200,
    margin: "0 auto",
  } satisfies CSSProperties,
  columns: {
    display: "flex",
    gap: 14,
    flexWrap: "wrap",
    alignItems: "stretch",
  } satisfies CSSProperties,
} as const;
