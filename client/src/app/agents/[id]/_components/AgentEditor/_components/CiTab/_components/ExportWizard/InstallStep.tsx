"use client";

import { useTranslations } from "next-intl";
import { Icon } from "@devdigest/ui";
import { s } from "./styles";

/** Install step (screenshot 4, US-5): pick "open a PR" (recommended,
 *  default — AC-19) or "copy files as a zip" (AC-21); after a successful
 *  `open_pr` install, shows the resulting PR link. */
export function InstallStep({
  action,
  onActionChange,
  repo,
  fileCount,
  prUrl,
}: {
  action: "open_pr" | "files";
  onActionChange: (v: "open_pr" | "files") => void;
  repo: string;
  fileCount: number;
  prUrl: string | null;
}) {
  const t = useTranslations("ci.exportWizard");

  if (prUrl) {
    return (
      <div style={s.stepWrap}>
        <p style={s.installedNote}>{t("installCardBody", { repo, count: fileCount })}</p>
        <a href={prUrl} target="_blank" rel="noreferrer" style={s.docsLink}>
          {prUrl}
        </a>
      </div>
    );
  }

  return (
    <div style={s.stepWrap}>
      <div
        role="radio"
        aria-checked={action === "open_pr"}
        style={s.installCard(action === "open_pr")}
        onClick={() => onActionChange("open_pr")}
      >
        <span style={s.installCardTitle}>
          <Icon.GitPullRequest size={15} />
          {t("installCardTitle")}
          <span style={s.recommendedBadge}>{t("recommended")}</span>
        </span>
        <p style={s.installCardBody}>{t("installCardBody", { repo: repo || t("ownerRepo"), count: fileCount })}</p>
      </div>
      <div
        role="radio"
        aria-checked={action === "files"}
        style={s.installCard(action === "files")}
        onClick={() => onActionChange("files")}
      >
        <span style={s.installCardTitle}>
          <Icon.Upload size={15} />
          {t("installCardZipTitle")}
        </span>
        <p style={s.installCardBody}>{t("installCardZipBody")}</p>
      </div>
      <a
        href="https://docs.github.com/en/actions/writing-workflows/quickstart"
        target="_blank"
        rel="noreferrer"
        style={s.docsLink}
      >
        {t("setupDocsLink")}
      </a>
    </div>
  );
}
