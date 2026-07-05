/* ContextDocDetail — right pane of the Project Context page: the selected
   document's header (path, badge, tokens, "used by N agents") and an inline
   preview of its on-disk content.

   SECURITY: the content is untrusted repo data. It is rendered with the same
   <Markdown> primitive the app already uses for other untrusted content (e.g.
   PR comment bodies in CommentCard) — react-markdown escapes raw HTML and
   sanitizes URLs (no rehype-raw, no dangerouslySetInnerHTML), so nothing in a
   document can execute or inject markup. At run time this same text only ever
   enters the reviewer prompt wrapUntrusted-wrapped, as data. */
"use client";

import { useTranslations } from "next-intl";
import { Badge, ErrorState, Markdown, Skeleton } from "@devdigest/ui";
import type { ContextDocument } from "@devdigest/shared";
import { useContextDocPreview } from "@/lib/hooks/context-docs";
import { FOLDER_COLOR } from "../ContextDocRow";
import { s } from "./styles";

export function ContextDocDetail({ repoId, doc }: { repoId: string; doc: ContextDocument }) {
  const t = useTranslations("projectContext");
  const { data, isLoading, isError, refetch } = useContextDocPreview(repoId, doc.path);

  return (
    <div style={s.detail}>
      <div style={s.head}>
        <span className="mono" style={s.name}>
          {doc.path}
        </span>
        <Badge color={FOLDER_COLOR[doc.folderType]}>{t(`folderType.${doc.folderType}`)}</Badge>
        <div style={s.meta}>
          <span>{t("row.tokens", { count: doc.tokens })}</span>
          <span style={s.dot}>·</span>
          <span>{t("row.usedBy", { count: doc.usedByAgents })}</span>
        </div>
      </div>
      <div style={s.body}>
        {isLoading ? (
          <Skeleton height={260} />
        ) : isError ? (
          <ErrorState body={t("preview.loadError")} onRetry={() => refetch()} />
        ) : data ? (
          <Markdown>{data}</Markdown>
        ) : (
          <p style={s.empty}>{t("preview.empty")}</p>
        )}
      </div>
    </div>
  );
}
