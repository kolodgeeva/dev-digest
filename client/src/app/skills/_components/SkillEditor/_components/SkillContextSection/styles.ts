import type { CSSProperties } from "react";

/** Co-located styles for the Skill Editor's "Project context to use" section. */
export const s = {
  wrap: { marginTop: 24 } satisfies CSSProperties,
  header: { display: "flex", alignItems: "baseline", gap: 12, marginBottom: 4 } satisfies CSSProperties,
  title: { fontSize: 14, fontWeight: 700 } satisfies CSSProperties,
  count: { fontSize: 12, color: "var(--text-secondary)" } satisfies CSSProperties,
  hint: { fontSize: 12, color: "var(--text-muted)", marginBottom: 10, lineHeight: 1.45 } satisfies CSSProperties,
  tokenTotal: { fontSize: 12, color: "var(--text-secondary)", marginBottom: 10, fontWeight: 600 } satisfies CSSProperties,
  search: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "6px 10px",
    borderRadius: 7,
    border: "1px solid var(--border)",
    background: "var(--bg-elevated)",
    marginBottom: 10,
  } satisfies CSSProperties,
  searchInput: {
    flex: 1,
    fontSize: 13,
    background: "transparent",
    border: "none",
    outline: "none",
    color: "var(--text-primary)",
  } satisfies CSSProperties,
  list: { display: "flex", flexDirection: "column", gap: 6, maxHeight: 260, overflow: "auto" } satisfies CSSProperties,
  row: (attached: boolean): CSSProperties => ({
    display: "flex",
    alignItems: "center",
    gap: 10,
    padding: "8px 10px",
    borderRadius: 7,
    border: "1px solid " + (attached ? "var(--border-strong)" : "var(--border)"),
    background: attached ? "var(--bg-hover)" : "var(--bg-elevated)",
  }),
  rowMain: { flex: 1, minWidth: 0 } satisfies CSSProperties,
  rowPath: {
    fontSize: 13,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  } satisfies CSSProperties,
  rowMeta: { fontSize: 11, color: "var(--text-muted)", marginTop: 2 } satisfies CSSProperties,
} as const;
