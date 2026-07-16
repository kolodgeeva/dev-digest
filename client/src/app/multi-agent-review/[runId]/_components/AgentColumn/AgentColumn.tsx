/* AgentColumn — one column per agent in Columns mode (mockup #4): colored
   left border, score badge (spinner while running / number when done /
   cancelled marker when cancelled), duration+cost, compact finding cards by
   severity, and a footer "View trace" link + finding count. */
"use client";

import { useTranslations } from "next-intl";
import { Icon, SeverityBadge } from "@devdigest/ui";
import type { FindingRecord, MultiAgentMember } from "@devdigest/shared";
import { formatDuration } from "@/lib/format-duration";
import { formatCost } from "@/lib/format-cost";
import { agentColor } from "../../../_lib/agent-colors";
import { s } from "./styles";

export function AgentColumn({
  index,
  member,
  findings,
  onViewTrace,
}: {
  index: number;
  member: MultiAgentMember;
  findings: FindingRecord[];
  onViewTrace: () => void;
}) {
  const t = useTranslations("multiAgentReview");
  const color = agentColor(index);

  return (
    <div style={s.column(color)}>
      <div style={s.header}>
        <div style={s.name}>{member.agent_name}</div>
        {member.status === "running" ? (
          <Icon.RefreshCw
            size={16}
            style={{ animation: "ddspin 1s linear infinite", color: "var(--text-muted)" }}
            aria-label={t("results.status.running")}
          />
        ) : member.status === "cancelled" ? (
          <span style={s.statusBadge("var(--text-muted)")}>{t("results.status.cancelled")}</span>
        ) : member.status === "failed" ? (
          <span style={s.statusBadge("var(--crit)")}>{t("results.status.failed")}</span>
        ) : (
          <span style={s.scoreBadge}>{member.score ?? "—"}</span>
        )}
      </div>

      <div style={s.metaRow}>
        {formatDuration(member.duration_ms)} · {formatCost(member.cost_usd)}
      </div>

      <div style={s.findingsList}>
        {findings.length === 0 ? (
          <div style={s.emptyNote}>{t("results.noFindings")}</div>
        ) : (
          findings.slice(0, 8).map((f) => (
            <div key={f.id} style={s.findingRow}>
              <SeverityBadge severity={f.severity} compact />
              <span style={s.findingTitle}>{f.title}</span>
            </div>
          ))
        )}
      </div>

      <div style={s.footer}>
        <button type="button" style={s.traceLink} onClick={onViewTrace}>
          {t("results.viewTrace")}
        </button>
        <span style={s.findingCount}>{t("results.findingCount", { count: findings.length })}</span>
      </div>
    </div>
  );
}
