import type { CSSProperties } from "react";

/** Co-located styles for EvalCaseModal (SPEC-03 — `09-target-evalcasemodal.png`). */
export const s = {
  body: { display: "flex", minHeight: 420 } satisfies CSSProperties,
  left: {
    flex: 1,
    minWidth: 0,
    padding: 24,
    borderRight: "1px solid var(--border)",
    display: "flex",
    flexDirection: "column",
    gap: 18,
  } satisfies CSSProperties,
  right: {
    flex: 1,
    minWidth: 0,
    padding: 24,
    display: "flex",
    flexDirection: "column",
    gap: 12,
  } satisfies CSSProperties,

  fieldLabel: { fontSize: 13, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 8 } satisfies CSSProperties,
  hint: { fontSize: 12, color: "var(--text-muted)", lineHeight: 1.45 } satisfies CSSProperties,

  expectedHeader: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 } satisfies CSSProperties,
  expectedTitleRow: { display: "flex", alignItems: "center", gap: 8 } satisfies CSSProperties,
  jsonBadge: (valid: boolean): CSSProperties => ({
    fontSize: 11,
    fontWeight: 600,
    padding: "2px 8px",
    borderRadius: 4,
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    color: valid ? "var(--ok)" : "var(--crit)",
    background: valid ? "var(--ok-bg, rgba(46,160,67,.12))" : "var(--crit-bg)",
  }),
  jsonTextarea: {
    width: "100%",
    flex: 1,
    minHeight: 260,
    resize: "vertical",
    padding: "12px 14px",
    borderRadius: 8,
    border: "1px solid var(--border-strong)",
    background: "var(--bg-elevated)",
    color: "var(--text-primary)",
    fontSize: 13,
    lineHeight: 1.5,
    outline: "none",
  } satisfies CSSProperties,

  lastRun: (pass: boolean): CSSProperties => ({
    display: "flex",
    alignItems: "center",
    gap: 8,
    fontSize: 13,
    padding: "8px 12px",
    borderRadius: 8,
    border: "1px solid " + (pass ? "var(--ok)" : "var(--crit)"),
    background: pass ? "var(--ok-bg, rgba(46,160,67,.1))" : "var(--crit-bg)",
    color: "var(--text-primary)",
  }),

  footer: { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 } satisfies CSSProperties,
  footerActions: { display: "flex", alignItems: "center", gap: 8 } satisfies CSSProperties,
  runOnSaveRow: { display: "flex", alignItems: "center", gap: 10, fontSize: 13, color: "var(--text-secondary)" } satisfies CSSProperties,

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
  } satisfies CSSProperties,

  error: { fontSize: 12, color: "var(--crit)" } satisfies CSSProperties,
} as const;
