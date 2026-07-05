/* ProjectContextView — the /project-context page. A global, repo-scoped route
   (mirrors /conventions): reads the active repo via useActiveRepo() and lists
   every discovered markdown document under its specs/docs/insights roots (at any
   depth). Two-pane master-detail: a filterable file list on the left, an inline
   read-only preview of the selected document on the right. Attaching a document
   to an agent/skill happens in the Agent Editor's Context tab / the Skill
   Editor, not here. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { EmptyState, ErrorState, Icon, Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { useActiveRepo } from "@/lib/repo-context";
import { useDocumentTitle } from "@/lib/hooks/use-document-title";
import { useContextDocs } from "@/lib/hooks/context-docs";
import { ContextDocRow } from "../ContextDocRow";
import { ContextDocDetail } from "../ContextDocDetail";
import { s } from "./styles";

export function ProjectContextView() {
  const t = useTranslations("projectContext");
  const { repoId, activeRepo } = useActiveRepo();
  useDocumentTitle(t("page.heading"));

  const { data, isLoading, isError, refetch } = useContextDocs(repoId);
  const [query, setQuery] = React.useState("");
  const [selectedPath, setSelectedPath] = React.useState<string | null>(null);

  const list = data ?? [];
  const q = query.trim().toLowerCase();
  const filtered = q ? list.filter((d) => d.path.toLowerCase().includes(q)) : list;
  const repoName = activeRepo?.name ?? t("page.repoFallback");
  const crumb = [{ label: t("page.crumbLab") }, { label: t("page.crumbTitle") }];

  // Keep a valid selection: default to the first filtered document.
  React.useEffect(() => {
    if (!filtered.length) {
      if (selectedPath !== null) setSelectedPath(null);
      return;
    }
    if (!selectedPath || !filtered.some((d) => d.path === selectedPath)) {
      setSelectedPath(filtered[0]!.path);
    }
  }, [filtered, selectedPath]);

  const selectedDoc = filtered.find((d) => d.path === selectedPath) ?? null;

  if (!repoId) {
    return (
      <AppShell crumb={crumb}>
        <div style={s.stateWrap}>
          <EmptyState icon="FileText" title={t("page.empty.title")} body={t("page.noRepo")} />
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell crumb={crumb}>
      <div style={s.shell}>
        <aside style={s.left}>
          <div style={s.leftHead}>
            <div style={s.kicker}>{t("page.kicker")}</div>
            <div style={s.repo}>{repoName}</div>
            {list.length > 0 && (
              <div style={s.count}>{t("page.docCount", { count: list.length })}</div>
            )}
          </div>

          <div style={s.toolbar}>
            <div style={s.search}>
              <Icon.Search size={13} style={{ color: "var(--text-muted)" }} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t("page.filterPlaceholder")}
                style={s.searchInput}
              />
            </div>
            <button
              type="button"
              onClick={() => refetch()}
              style={s.iconBtn}
              title={t("page.refresh")}
              aria-label={t("page.refresh")}
            >
              <Icon.RefreshCw size={14} />
            </button>
          </div>

          {isLoading ? (
            <div style={s.list}>
              <Skeleton height={48} />
              <Skeleton height={48} />
              <Skeleton height={48} />
            </div>
          ) : isError ? (
            <ErrorState body={t("page.loadError")} onRetry={() => refetch()} />
          ) : list.length === 0 ? (
            <EmptyState icon="FileText" title={t("page.empty.title")} body={t("page.empty.body")} />
          ) : filtered.length === 0 ? (
            <p style={s.noMatches}>{t("page.noMatches")}</p>
          ) : (
            <div style={s.list}>
              {filtered.map((doc) => (
                <ContextDocRow
                  key={doc.path}
                  doc={doc}
                  selected={doc.path === selectedPath}
                  onSelect={() => setSelectedPath(doc.path)}
                />
              ))}
            </div>
          )}
        </aside>

        <section style={s.right}>
          {selectedDoc ? (
            <ContextDocDetail repoId={repoId} doc={selectedDoc} />
          ) : (
            <div style={s.rightEmpty}>
              <EmptyState
                icon="FileText"
                title={t("page.detailEmpty.title")}
                body={t("page.detailEmpty.body")}
              />
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
