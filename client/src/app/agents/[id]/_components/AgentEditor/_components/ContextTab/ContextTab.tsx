/* ContextTab — attach repo project-context documents (specs/docs/insights
   markdown) to this agent. Mirrors SkillsTab/SkillsTab.tsx: lists every
   document discovered in the active repo with a toggle; attached docs sort
   first in their injection order (order matters — earlier documents appear
   earlier in the assembled `## Project context` prompt block) and are
   drag-reorderable by the handle. Both toggling and reordering persist via
   POST /agents/:id/context-docs { paths } (array order = prompt order).
   Documents inherited from this agent's enabled skills are resolved at run
   time (run-executor) and are not shown/edited here — this tab only manages
   the agent's OWN direct attachments. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, EmptyState, ErrorState, Icon, Skeleton, Toggle } from "@devdigest/ui";
import type { Agent } from "@devdigest/shared";
import { useActiveRepo } from "@/lib/repo-context";
import { useAgentContextDocs, useSetAgentContextDocs } from "@/lib/hooks/agents";
import { useContextDocs } from "@/lib/hooks/context-docs";
import { orderedPaths, filterAndRank, reorder, tokenTotal } from "./helpers";
import { s } from "./styles";

export function ContextTab({ agent }: { agent: Agent }) {
  const t = useTranslations("agents");
  const { repoId } = useActiveRepo();
  const docs = useContextDocs(repoId);
  const links = useAgentContextDocs(agent.id);
  const setDocs = useSetAgentContextDocs();
  const [query, setQuery] = React.useState("");

  // Local, optimistic copy of the attached order so toggling and drag-reorder
  // update instantly; it re-syncs whenever the server link set changes.
  const serverAttached = orderedPaths(links.data ?? []);
  const serverKey = serverAttached.join(",");
  const [attachedPaths, setAttachedPaths] = React.useState<string[]>(serverAttached);
  const [dragPath, setDragPath] = React.useState<string | null>(null);
  React.useEffect(() => {
    setAttachedPaths(serverAttached);
  }, [serverKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const attachedSet = new Set(attachedPaths);

  const persist = (next: string[]) => {
    setAttachedPaths(next);
    setDocs.mutate({ agentId: agent.id, paths: next });
  };
  const toggle = (path: string, on: boolean) =>
    persist(on ? [...attachedPaths, path] : attachedPaths.filter((p) => p !== path));

  // Drag-reorder among attached rows: reorder live on drag-over, persist on drop.
  const onDragOver = (overPath: string) => {
    if (!dragPath || dragPath === overPath) return;
    setAttachedPaths((prev) => reorder(prev, dragPath, overPath));
  };
  const onDragEnd = () => {
    if (dragPath) setDocs.mutate({ agentId: agent.id, paths: attachedPaths });
    setDragPath(null);
  };

  if (!repoId) {
    return <EmptyState icon="FileText" title={t("context.title")} body={t("context.noRepo")} />;
  }
  if (docs.isError) return <ErrorState body={t("context.title")} onRetry={() => docs.refetch()} />;
  if (docs.isLoading || links.isLoading) {
    return (
      <div style={s.wrap}>
        <Skeleton height={56} />
        <Skeleton height={56} />
      </div>
    );
  }

  const all = docs.data ?? [];
  const ranked = filterAndRank(all, attachedPaths, query);
  const total = tokenTotal(all, attachedPaths);

  return (
    <div style={s.wrap}>
      <div style={s.header}>
        <h2 style={s.h2}>{t("context.title")}</h2>
        <span style={s.count}>{t("context.attachedCount", { linked: attachedPaths.length, total: all.length })}</span>
      </div>
      <p style={s.hint}>{t("context.orderHint")}</p>
      <div style={s.search}>
        <Icon.Search size={13} style={{ color: "var(--text-muted)" }} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("context.filterPlaceholder")}
          style={s.searchInput}
        />
      </div>
      <div style={s.tokenTotal}>{t("context.tokenTotal", { count: total })}</div>
      {all.length === 0 ? (
        <EmptyState icon="FileText" title={t("context.title")} body={t("context.empty")} />
      ) : (
        <div style={s.list}>
          {ranked.map((doc) => {
            const attached = attachedSet.has(doc.path);
            const orderNo = attached ? attachedPaths.indexOf(doc.path) + 1 : null;
            return (
              <div
                key={doc.path}
                style={s.row(attached, dragPath === doc.path)}
                draggable={attached}
                onDragStart={() => attached && setDragPath(doc.path)}
                onDragOver={(e) => {
                  e.preventDefault();
                  onDragOver(doc.path);
                }}
                onDrop={(e) => e.preventDefault()}
                onDragEnd={onDragEnd}
              >
                <span
                  style={s.handle(attached)}
                  aria-hidden="true"
                  title={attached ? t("context.dragTitle") : undefined}
                >
                  <Icon.Menu size={14} />
                </span>
                <span style={s.orderNo}>{orderNo ?? ""}</span>
                <div style={s.rowMain}>
                  <div style={s.rowName}>
                    <Icon.FileText size={14} style={{ color: "var(--accent)", flexShrink: 0 }} />
                    <span className="mono" style={s.rowPath}>
                      {doc.path}
                    </span>
                    <Badge color="var(--text-secondary)">{t(`context.folderType.${doc.folderType}`)}</Badge>
                  </div>
                  <div style={s.rowDesc}>
                    {t("context.tokens", { count: doc.tokens })} · {t("context.usedBy", { count: doc.usedByAgents })}
                  </div>
                </div>
                <Toggle on={attached} onChange={(on) => toggle(doc.path, on)} size={16} />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
