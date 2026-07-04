import type { CSSProperties } from "react";

/** Co-located styles for the Project Context detail/preview pane. */
export const s = {
  detail: { display: "flex", flexDirection: "column", gap: 16, minWidth: 0 } satisfies CSSProperties,
  head: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    flexWrap: "wrap",
    paddingBottom: 14,
    borderBottom: "1px solid var(--border)",
  } satisfies CSSProperties,
  name: { fontSize: 15, fontWeight: 700, color: "var(--text-primary)" } satisfies CSSProperties,
  meta: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    fontSize: 12,
    color: "var(--text-muted)",
    marginLeft: "auto",
  } satisfies CSSProperties,
  dot: { color: "var(--text-muted)" } satisfies CSSProperties,
  body: { fontSize: 14, lineHeight: 1.6, color: "var(--text-secondary)", minWidth: 0 } satisfies CSSProperties,
  empty: { fontSize: 13, color: "var(--text-muted)" } satisfies CSSProperties,
} as const;
