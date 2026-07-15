"use client";

import { useTranslations } from "next-intl";
import { FormField, TextInput } from "@devdigest/ui";
import type { CiTarget } from "@devdigest/shared";
import { s } from "./styles";

/** Only `gha` is functionally selectable — the others render disabled
 *  "coming soon" cards (AC-2). */
const TARGET_KEYS: readonly CiTarget[] = ["gha", "circle", "jenkins", "cli"];

export function TargetStep({
  repo,
  onRepoChange,
}: {
  repo: string;
  onRepoChange: (v: string) => void;
}) {
  const t = useTranslations("ci.exportWizard");
  return (
    <div style={s.stepWrap}>
      <div style={s.targetGrid} role="radiogroup" aria-label={t("steps.target")}>
        {TARGET_KEYS.map((key) => {
          const selectable = key === "gha";
          return (
            <div
              key={key}
              style={s.targetCard(selectable, !selectable)}
              role="radio"
              aria-checked={selectable}
              aria-disabled={!selectable}
            >
              <div style={s.targetCardHeader}>
                <span style={s.targetCardTitle}>{t(`targets.${key}`)}</span>
                {selectable ? (
                  <span style={s.recommendedBadge}>{t("recommended")}</span>
                ) : (
                  <span style={s.comingSoonBadge}>{t("targets.comingSoon")}</span>
                )}
              </div>
              <p style={s.targetCardDesc}>{t(`targets.${key}Desc`)}</p>
            </div>
          );
        })}
      </div>
      <FormField label={t("repoLabel")} hint={t("repoHint")}>
        <TextInput value={repo} onChange={onRepoChange} placeholder={t("repoPlaceholder")} mono />
      </FormField>
    </div>
  );
}
