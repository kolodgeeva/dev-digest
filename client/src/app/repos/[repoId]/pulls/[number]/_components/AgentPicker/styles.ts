import type { CSSProperties } from "react";

/** Co-located styles for AgentPicker (SPEC-04 mockup #1: "Pick agents to run"). */
export const s = {
  panel: {
    position: "absolute",
    top: "calc(100% + 6px)",
    right: 0,
    width: 280,
    background: "var(--bg-elevated)",
    border: "1px solid var(--border-strong)",
    borderRadius: 9,
    boxShadow: "var(--shadow-modal)",
    padding: 12,
    zIndex: 40,
    display: "flex",
    flexDirection: "column",
    gap: 10,
  },
  mergedWarning: {
    fontSize: 12,
    color: "var(--text-secondary)",
    background: "var(--bg-hover)",
    borderRadius: 6,
    padding: "6px 8px",
  },
  title: {
    fontSize: 12.5,
    fontWeight: 600,
    color: "var(--text-secondary)",
  },
  list: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
    maxHeight: 260,
    overflowY: "auto",
  },
  row: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  hint: {
    fontSize: 12,
    color: "var(--text-muted)",
    flexShrink: 0,
  },
  emptyNote: {
    fontSize: 13,
    color: "var(--text-muted)",
  },
  configureLink: {
    background: "none",
    border: "none",
    padding: 0,
    fontSize: 12.5,
    color: "var(--text-muted)",
    textAlign: "left",
    cursor: "pointer",
  },
} satisfies Record<string, CSSProperties>;
