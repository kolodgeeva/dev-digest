import type { CSSProperties } from "react";

/** Co-located styles for the workspace `/ci-runs` page — mirrors
 *  `app/eval/_components/EvalDashboardView/styles.ts`'s table pattern. */
export const s = {
  shell: { padding: "28px 32px", maxWidth: 1280, display: "flex", flexDirection: "column", gap: 20 } satisfies CSSProperties,
  header: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 } satisfies CSSProperties,
  h1: { fontSize: 22, fontWeight: 700 } satisfies CSSProperties,
  subtitle: { fontSize: 13.5, color: "var(--text-secondary)", marginTop: 4 } satisfies CSSProperties,
  headerActions: { display: "flex", alignItems: "center", gap: 10 } satisfies CSSProperties,

  filterBar: { display: "flex", gap: 8 } satisfies CSSProperties,
  filterSelect: { minWidth: 160 } satisfies CSSProperties,

  table: { display: "flex", flexDirection: "column", border: "1px solid var(--border)", borderRadius: 9, overflow: "hidden" } satisfies CSSProperties,
  headerRow: {
    display: "grid",
    gridTemplateColumns: "1fr 0.9fr 1.3fr 1fr 0.8fr 0.7fr 0.7fr 0.7fr 0.6fr",
    gap: 12,
    padding: "8px 14px",
    fontSize: 11,
    fontWeight: 600,
    color: "var(--text-muted)",
    textTransform: "uppercase",
    background: "var(--bg-elevated)",
  } satisfies CSSProperties,
  row: {
    display: "grid",
    gridTemplateColumns: "1fr 0.9fr 1.3fr 1fr 0.8fr 0.7fr 0.7fr 0.7fr 0.6fr",
    alignItems: "center",
    gap: 12,
    padding: "10px 14px",
    fontSize: 13,
    borderTop: "1px solid var(--border)",
  } satisfies CSSProperties,
  statusDot: (color: string): CSSProperties => ({
    width: 7,
    height: 7,
    borderRadius: 99,
    background: color,
    display: "inline-block",
    marginRight: 6,
  }),
  link: { color: "var(--accent)" } satisfies CSSProperties,
} as const;
