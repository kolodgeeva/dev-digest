"use client";

import { useTranslations } from "next-intl";
import { Checkbox, Icon } from "@devdigest/ui";
import { useSecretsStatus } from "@/lib/hooks";
import { TRIGGER_KEYS } from "./helpers";
import { s } from "./styles";

const POST_AS_KEYS = ["github_review", "pr_comment", "none"] as const;

/**
 * Configure step (screenshot 3): trigger toggles (AC-15/16), a read-only
 * "secrets expected" panel (AC-17 — backed by the STUDIO's own local secrets
 * status, `GET /settings/secrets-status`, never a GitHub call), post-results
 * radio, and a block-merge info callout.
 */
export function ConfigureStep({
  triggers,
  onToggleTrigger,
  postAs,
  onPostAsChange,
}: {
  triggers: string[];
  onToggleTrigger: (key: string) => void;
  postAs: "github_review" | "pr_comment" | "none";
  onPostAsChange: (v: "github_review" | "pr_comment" | "none") => void;
}) {
  const t = useTranslations("ci.exportWizard");
  // Local-only check (no GitHub call) — informs the "not set / ready" pill.
  const secretsStatus = useSecretsStatus();
  const openrouterReady = secretsStatus.data?.openrouter ?? false;

  return (
    <div style={s.stepWrap}>
      <div style={s.section}>
        <span style={s.sectionLabel}>{t("triggerLabel")}</span>
        <div style={s.triggerRow}>
          {TRIGGER_KEYS.map((key) => (
            <Checkbox
              key={key}
              checked={triggers.includes(key)}
              onChange={() => onToggleTrigger(key)}
              label={t(`triggers.${key}`)}
            />
          ))}
        </div>
      </div>

      <div style={s.section}>
        <span style={s.sectionLabel}>{t("secretsExpected")}</span>
        <div style={s.secretsTable}>
          <div style={s.secretsRowFirst}>
            <span className="mono">OPENROUTER_API_KEY</span>
            <span style={{ color: openrouterReady ? "var(--ok)" : "var(--text-muted)" }}>
              {openrouterReady ? t("secretStatus.ready") : t("secretStatus.notSet")}
            </span>
          </div>
          <div style={s.secretsRow}>
            <span className="mono">GITHUB_TOKEN</span>
            <span style={{ color: "var(--text-muted)" }}>{t("secretStatus.autoProvided")}</span>
          </div>
        </div>
        <p style={{ fontSize: 11.5, color: "var(--text-muted)", margin: 0 }}>{t("secretsCaption")}</p>
      </div>

      <div style={s.section}>
        <span style={s.sectionLabel}>{t("postResultsLabel")}</span>
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {POST_AS_KEYS.map((key) => (
            <label key={key} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5 }}>
              <input
                type="radio"
                name="post-as"
                checked={postAs === key}
                onChange={() => onPostAsChange(key)}
              />
              {t(`postAs.${key === "github_review" ? "githubReview" : key === "pr_comment" ? "prComment" : "none"}`)}
            </label>
          ))}
        </div>
      </div>

      <div style={s.callout}>
        <Icon.Info size={16} />
        <div>
          <strong>{t("blockMergeTitle")}</strong>
          <div>{t("blockMergeDesc")}</div>
        </div>
      </div>
    </div>
  );
}
