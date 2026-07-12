import type { CSSProperties } from "react";

/** Co-located styles for the Compare-runs modal. Per-metric deltas + cost
 *  ONLY — no prompt diff, no "Promote" action (firm Non-goal; design
 *  `07-target-compare-runs-modal.png` shows both but that's not built). */
export const s = {
  body: { padding: 24 } satisfies CSSProperties,
  cards: { display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12 } satisfies CSSProperties,
  card: {
    padding: "14px 16px",
    borderRadius: 9,
    border: "1px solid var(--border)",
    background: "var(--bg-elevated)",
  } satisfies CSSProperties,
  cardLabel: { fontSize: 11, fontWeight: 600, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 0.3 } satisfies CSSProperties,
  cardValues: { display: "flex", alignItems: "baseline", gap: 8, marginTop: 8 } satisfies CSSProperties,
  from: { fontSize: 14, color: "var(--text-muted)" } satisfies CSSProperties,
  to: { fontSize: 20, fontWeight: 700 } satisfies CSSProperties,
  delta: (dir: "up" | "down" | "flat"): CSSProperties => ({
    display: "inline-flex",
    alignItems: "center",
    gap: 3,
    fontSize: 12,
    fontWeight: 600,
    marginTop: 4,
    color: dir === "up" ? "var(--ok)" : dir === "down" ? "var(--crit)" : "var(--text-muted)",
  }),
} as const;
