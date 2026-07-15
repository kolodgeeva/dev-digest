/* WhereAgentsDisagree — shared full-width disagreement block (mockups #4/#5).
   One row per DisagreementGroup: file+line-range+category, a "CONFLICT" tag
   when applicable, and one cell per agent — either its verdict (severity +
   count via the vendored SeverityBadge) or a muted, STATIC "did not flag"
   cell (never a fabricated per-agent reason, AC-20). A "Show only conflicts"
   toggle filters to `is_conflict` groups; an explicit empty state covers both
   "no groups at all" and "conflicts-only filter matched nothing" (EC-9).
   Rendered in both Columns and Tabs+detail view modes (shared component). */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { SeverityBadge, CategoryTag } from "@devdigest/ui";
import type { DisagreementGroup } from "@devdigest/shared";
import { s } from "./styles";

export function WhereAgentsDisagree({ groups }: { groups: DisagreementGroup[] }) {
  const t = useTranslations("multiAgentReview");
  const [onlyConflicts, setOnlyConflicts] = React.useState(false);
  const visible = onlyConflicts ? groups.filter((g) => g.is_conflict) : groups;

  return (
    <div style={s.root}>
      <div style={s.header}>
        <div style={s.title}>{t("disagreement.title")}</div>
        <button
          type="button"
          aria-pressed={onlyConflicts}
          style={s.toggle(onlyConflicts)}
          onClick={() => setOnlyConflicts((v) => !v)}
        >
          {t("disagreement.onlyConflicts")}
        </button>
      </div>

      {groups.length === 0 ? (
        <div style={s.empty}>{t("disagreement.emptyNone")}</div>
      ) : visible.length === 0 ? (
        <div style={s.empty}>{t("disagreement.emptyFiltered")}</div>
      ) : (
        <div style={s.rows}>
          {visible.map((g, i) => {
            const lineRange = g.end_line !== g.start_line ? `${g.start_line}-${g.end_line}` : `${g.start_line}`;
            return (
              <div key={`${g.file}:${g.start_line}:${g.end_line}:${g.category}:${i}`} style={s.row}>
                <div style={s.location}>
                  <span className="mono" style={s.file}>
                    {g.file}
                  </span>
                  <span className="mono" style={s.lines}>
                    :{lineRange}
                  </span>
                  <CategoryTag category={g.category} />
                  {g.is_conflict && <span style={s.conflictTag}>{t("disagreement.conflict")}</span>}
                </div>
                <div style={s.cells}>
                  {g.cells.map((c) => (
                    <div key={c.agent_id} style={s.cell(c.flagged)}>
                      <div style={s.agentName}>{c.agent_name}</div>
                      {c.flagged && c.severity ? (
                        <SeverityBadge
                          severity={c.severity}
                          count={(c.finding_count ?? 1) > 1 ? (c.finding_count ?? undefined) : undefined}
                        />
                      ) : (
                        <div style={s.noFinding}>{t("disagreement.noFindingHere")}</div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
