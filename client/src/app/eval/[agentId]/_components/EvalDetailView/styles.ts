import type { CSSProperties } from "react";

/** Co-located styles for the agent eval detail page (`06-target-agent-eval-detail-page.png`). */
export const s = {
  shell: { padding: "28px 32px", maxWidth: 1200, display: "flex", flexDirection: "column", gap: 24 } satisfies CSSProperties,
  header: { display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 16 } satisfies CSSProperties,
  back: { fontSize: 13, color: "var(--text-secondary)", textDecoration: "none" } satisfies CSSProperties,
  h1: { fontSize: 20, fontWeight: 700, marginTop: 6, display: "flex", alignItems: "center", gap: 10 } satisfies CSSProperties,
  modelTag: { fontSize: 12, fontWeight: 500, color: "var(--text-muted)", background: "var(--bg-elevated)", padding: "2px 8px", borderRadius: 5 } satisfies CSSProperties,
  subtitle: { fontSize: 13.5, color: "var(--text-secondary)", marginTop: 4 } satisfies CSSProperties,

  alertBanner: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "10px 14px",
    borderRadius: 8,
    border: "1px solid var(--warn)",
    background: "var(--warn-bg, rgba(210,153,34,.1))",
    color: "var(--text-primary)",
    fontSize: 13.5,
  } satisfies CSSProperties,

  cards: { display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 } satisfies CSSProperties,
  section: { display: "flex", flexDirection: "column", gap: 12 } satisfies CSSProperties,
  h2: { fontSize: 13, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 0.3 } satisfies CSSProperties,

  table: { display: "flex", flexDirection: "column", border: "1px solid var(--border)", borderRadius: 9, overflow: "hidden" } satisfies CSSProperties,
  tableRow: {
    display: "grid",
    gridTemplateColumns: "28px 1.3fr 0.6fr 0.6fr 0.6fr 0.7fr 0.6fr",
    alignItems: "center",
    gap: 12,
    padding: "10px 14px",
    fontSize: 13,
    borderTop: "1px solid var(--border)",
  } satisfies CSSProperties,
  tableHeaderRow: {
    display: "grid",
    gridTemplateColumns: "28px 1.3fr 0.6fr 0.6fr 0.6fr 0.7fr 0.6fr",
    gap: 12,
    padding: "8px 14px",
    fontSize: 11,
    fontWeight: 600,
    color: "var(--text-muted)",
    textTransform: "uppercase",
    background: "var(--bg-elevated)",
  } satisfies CSSProperties,
} as const;
