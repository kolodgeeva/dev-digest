/* AgentEstimateRow — one agent row on the Configure-run page (mockup #3):
   colored left border, checkbox, name + one-line description, and a
   `8.2s · $0.06`-style per-agent estimate (or "—" without history). */
"use client";

import { Checkbox } from "@devdigest/ui";
import type { PerAgentEstimate } from "@devdigest/shared";
import { formatDuration } from "@/lib/format-duration";
import { formatCost } from "@/lib/format-cost";
import { agentColor } from "../../_lib/agent-colors";
import { s } from "./styles";

export function AgentEstimateRow({
  index,
  name,
  description,
  checked,
  disabled,
  estimate,
  onToggle,
}: {
  index: number;
  name: string;
  description?: string | null;
  checked: boolean;
  disabled?: boolean;
  estimate?: PerAgentEstimate;
  onToggle: () => void;
}) {
  const color = agentColor(index);
  const time = formatDuration(estimate?.time_ms_avg ?? null);
  const cost = formatCost(estimate?.cost_usd_avg ?? null);
  return (
    <div style={s.card(color, !!disabled)} onClick={disabled ? undefined : onToggle}>
      <div onClick={(e) => e.stopPropagation()}>
        <Checkbox checked={checked} onChange={onToggle} />
      </div>
      <div style={s.body}>
        <div style={s.nameRow}>
          <span style={s.name}>{name}</span>
        </div>
        {description && <div style={s.summary}>{description}</div>}
      </div>
      <span style={s.estimate}>
        {time} · {cost}
      </span>
    </div>
  );
}
