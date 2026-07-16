"use client";

import { useTranslations } from "next-intl";
import { Button } from "@devdigest/ui";
import { s } from "./styles";

/** Back/Continue/Install footer — one place owning the per-step button set. */
export function WizardFooter({
  step,
  repo,
  installing,
  installed,
  onBack,
  onContinue,
  onInstall,
  onDone,
}: {
  step: number;
  repo: string;
  installing: boolean;
  installed: boolean;
  onBack: () => void;
  onContinue: () => void;
  onInstall: () => void;
  onDone: () => void;
}) {
  const t = useTranslations("ci.exportWizard");

  if (installed) {
    return (
      <div style={s.footer}>
        <span />
        <Button kind="primary" onClick={onDone}>
          {t("done")}
        </Button>
      </div>
    );
  }

  return (
    <div style={s.footer}>
      {step > 0 ? (
        <Button kind="secondary" onClick={onBack} disabled={installing}>
          {t("back")}
        </Button>
      ) : (
        <span />
      )}
      {step < 3 ? (
        <Button kind="primary" disabled={step === 0 && !repo.trim()} onClick={onContinue}>
          {t("continue")}
        </Button>
      ) : (
        <Button kind="primary" loading={installing} onClick={onInstall}>
          {installing ? t("installing") : t("install")}
        </Button>
      )}
    </div>
  );
}
