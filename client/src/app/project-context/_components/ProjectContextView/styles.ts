import type { CSSProperties } from "react";

/** Co-located styles for the /project-context page — two-pane master-detail. */
export const s = {
  shell: {
    display: "flex",
    height: "calc(100vh - 116px)",
    minHeight: 420,
    width: "100%",
  } satisfies CSSProperties,

  // ---- Left pane: filterable file list --------------------------------------
  left: {
    width: 340,
    flexShrink: 0,
    display: "flex",
    flexDirection: "column",
    gap: 12,
    padding: "20px 16px",
    borderRight: "1px solid var(--border)",
    overflowY: "auto",
  } satisfies CSSProperties,
  leftHead: { display: "flex", flexDirection: "column", gap: 2 } satisfies CSSProperties,
  kicker: {
    fontSize: 11,
    fontWeight: 700,
    letterSpacing: "0.06em",
    textTransform: "uppercase",
    color: "var(--text-muted)",
  } satisfies CSSProperties,
  repo: { fontSize: 15, fontWeight: 700, color: "var(--text-primary)" } satisfies CSSProperties,
  count: { fontSize: 12, color: "var(--text-muted)" } satisfies CSSProperties,
  toolbar: { display: "flex", alignItems: "center", gap: 8 } satisfies CSSProperties,
  search: {
    flex: 1,
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "7px 10px",
    borderRadius: 7,
    border: "1px solid var(--border)",
    background: "var(--bg-elevated)",
    minWidth: 0,
  } satisfies CSSProperties,
  searchInput: {
    flex: 1,
    fontSize: 13,
    background: "transparent",
    border: "none",
    outline: "none",
    color: "var(--text-primary)",
    minWidth: 0,
  } satisfies CSSProperties,
  iconBtn: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: 32,
    height: 32,
    borderRadius: 7,
    border: "1px solid var(--border)",
    background: "var(--bg-elevated)",
    color: "var(--text-secondary)",
    cursor: "pointer",
    flexShrink: 0,
  } satisfies CSSProperties,
  list: { display: "flex", flexDirection: "column", gap: 8 } satisfies CSSProperties,
  noMatches: { fontSize: 13, color: "var(--text-muted)", padding: "6px 2px" } satisfies CSSProperties,

  // ---- Right pane: selected document preview --------------------------------
  right: { flex: 1, minWidth: 0, overflowY: "auto", padding: "24px 28px" } satisfies CSSProperties,
  rightEmpty: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    height: "100%",
  } satisfies CSSProperties,

  stateWrap: { padding: "48px 28px" } satisfies CSSProperties,
} as const;
