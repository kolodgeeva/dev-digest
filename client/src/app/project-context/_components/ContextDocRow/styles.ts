import type { CSSProperties } from "react";

/** Co-located styles for one ContextDocRow (a selectable file-list item). */
export const s = {
  row: {
    display: "flex",
    alignItems: "center",
    gap: 11,
    padding: "9px 11px",
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "var(--border)",
    background: "var(--bg-elevated)",
    width: "100%",
    textAlign: "left",
    font: "inherit",
    color: "inherit",
    cursor: "pointer",
  } satisfies CSSProperties,
  rowSelected: {
    borderColor: "var(--accent)",
    boxShadow: "inset 2px 0 0 var(--accent)",
  } satisfies CSSProperties,
  main: { flex: 1, minWidth: 0 } satisfies CSSProperties,
  pathRow: { display: "flex", alignItems: "center", gap: 8, minWidth: 0 } satisfies CSSProperties,
  path: {
    fontSize: 13,
    fontWeight: 600,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  } satisfies CSSProperties,
  meta: {
    display: "flex",
    alignItems: "center",
    gap: 6,
    fontSize: 12,
    color: "var(--text-muted)",
    marginTop: 3,
  } satisfies CSSProperties,
  dot: { color: "var(--text-muted)" } satisfies CSSProperties,
} as const;
