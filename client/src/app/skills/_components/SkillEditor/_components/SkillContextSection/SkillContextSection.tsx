/* SkillContextSection — "Project context to use" block inside the Skill
   Editor's Config tab. Lists every document discovered in the active repo
   with a toggle + filter + a live token total; inherited by any agent that
   uses this skill (paths + order only, never text — SPEC-01). Toggling
   persists immediately via POST /skills/:id/context-docs { paths }, same
   persist-on-toggle contract as the Agent Editor's Context tab / Skills tab. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Badge, EmptyState, Icon, Skeleton, Toggle } from "@devdigest/ui";
import { useActiveRepo } from "@/lib/repo-context";
import { useSetSkillContextDocs, useSkillContextDocs } from "@/lib/hooks/skills";
import { useContextDocs } from "@/lib/hooks/context-docs";
import { filterAndRank, tokenTotal } from "./helpers";
import { s } from "./styles";

export function SkillContextSection({ skillId }: { skillId: string }) {
  const t = useTranslations("skills");
  const { repoId } = useActiveRepo();
  const docs = useContextDocs(repoId);
  const links = useSkillContextDocs(skillId);
  const setDocs = useSetSkillContextDocs();
  const [query, setQuery] = React.useState("");

  const serverAttached = React.useMemo(
    () => [...(links.data ?? [])].sort((a, b) => a.order - b.order).map((l) => l.path),
    [links.data],
  );
  const serverKey = serverAttached.join(",");
  const [attachedPaths, setAttachedPaths] = React.useState<string[]>(serverAttached);
  React.useEffect(() => {
    setAttachedPaths(serverAttached);
  }, [serverKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const attachedSet = new Set(attachedPaths);
  const toggle = (path: string, on: boolean) => {
    const next = on ? [...attachedPaths, path] : attachedPaths.filter((p) => p !== path);
    setAttachedPaths(next);
    setDocs.mutate({ skillId, paths: next });
  };

  if (!repoId) {
    return (
      <div style={s.wrap}>
        <h3 style={s.title}>{t("editor.context.title")}</h3>
        <p style={s.hint}>{t("editor.context.noRepo")}</p>
      </div>
    );
  }
  if (docs.isLoading || links.isLoading) {
    return (
      <div style={s.wrap}>
        <h3 style={s.title}>{t("editor.context.title")}</h3>
        <Skeleton height={48} />
      </div>
    );
  }

  const all = docs.data ?? [];
  const ranked = filterAndRank(all, attachedPaths, query);
  const total = tokenTotal(all, attachedPaths);

  return (
    <div style={s.wrap}>
      <div style={s.header}>
        <h3 style={s.title}>{t("editor.context.title")}</h3>
        <span style={s.count}>{t("editor.context.attachedCount", { linked: attachedPaths.length, total: all.length })}</span>
      </div>
      <p style={s.hint}>{t("editor.context.hint")}</p>
      {all.length === 0 ? (
        <EmptyState icon="FileText" title={t("editor.context.title")} body={t("editor.context.empty")} />
      ) : (
        <>
          <div style={s.search}>
            <Icon.Search size={13} style={{ color: "var(--text-muted)" }} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("editor.context.filterPlaceholder")}
              style={s.searchInput}
            />
          </div>
          <div style={s.tokenTotal}>{t("editor.context.tokenTotal", { count: total })}</div>
          <div style={s.list}>
            {ranked.map((doc) => {
              const attached = attachedSet.has(doc.path);
              return (
                <div key={doc.path} style={s.row(attached)}>
                  <div style={s.rowMain}>
                    <div className="mono" style={s.rowPath}>
                      {doc.path}
                    </div>
                    <div style={s.rowMeta}>
                      <Badge color="var(--text-secondary)">{t(`editor.context.folderType.${doc.folderType}`)}</Badge>{" "}
                      {t("editor.context.tokens", { count: doc.tokens })}
                    </div>
                  </div>
                  <Toggle on={attached} onChange={(on) => toggle(doc.path, on)} size={16} />
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
