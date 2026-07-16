"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { Modal, ExportWizardSteps } from "@devdigest/ui";
import type { Agent } from "@devdigest/shared";
import { useExportCi } from "@/lib/hooks/ci";
import { useToast } from "@/lib/toast";
import { TargetStep } from "./TargetStep";
import { PreviewStep } from "./PreviewStep";
import { ConfigureStep } from "./ConfigureStep";
import { InstallStep } from "./InstallStep";
import { WizardFooter } from "./WizardFooter";
import { DEFAULT_TRIGGERS, buildExportInput, downloadFilesAsZip, toggleTrigger } from "./helpers";
import type { WizardState } from "./types";
import { s } from "./styles";

const STEP_KEYS = ["target", "preview", "configure", "install"] as const;

/**
 * Export to CI wizard (US-1..US-8): Target → Preview → Configure → Install.
 * Opens on Target (AC-1). Generation (Preview) is a real, cheap, 0-LLM-call
 * server round trip with `action: "files"` (AC-21) so the file list/contents
 * shown are real, not a client-side mock; the FINAL Install call re-sends
 * the fully-configured request (whichever action the user picked).
 */
export function ExportWizard({ agent, onClose }: { agent: Agent; onClose: () => void }) {
  const t = useTranslations("ci.exportWizard");
  const toast = useToast();
  const exportCi = useExportCi();
  const [state, setState] = React.useState<WizardState>({
    step: 0,
    repo: "",
    base: "main",
    action: "open_pr",
    triggers: DEFAULT_TRIGGERS,
    postAs: "github_review",
  });
  const [selectedPath, setSelectedPath] = React.useState<string | null>(null);
  const [prUrl, setPrUrl] = React.useState<string | null>(null);

  const labels = STEP_KEYS.map((k) => t(`steps.${k}`));
  const files = exportCi.data?.files ?? [];

  const goToPreview = () => {
    setState((st) => ({ ...st, step: 1 }));
    exportCi.mutate(
      { agentId: agent.id, input: buildExportInput(state, { action: "files" }) },
      {
        onSuccess: (data) =>
          setSelectedPath(data.files.find((f) => f.editable)?.path ?? data.files[0]?.path ?? null),
        onError: () => toast.error(t("error")),
      },
    );
  };

  const install = () => {
    exportCi.mutate(
      { agentId: agent.id, input: buildExportInput(state) },
      {
        onSuccess: async (data) => {
          if (state.action === "open_pr") {
            setPrUrl(data.pr_url);
          } else {
            await downloadFilesAsZip(data.files, `devdigest-ci-${agent.id}.zip`);
            onClose();
          }
        },
        onError: () => toast.error(t("error")),
      },
    );
  };

  const back = () => setState((st) => ({ ...st, step: Math.max(0, st.step - 1) }));
  const continueStep = () => (state.step === 0 ? goToPreview() : setState((st) => ({ ...st, step: st.step + 1 })));

  return (
    <Modal
      width={880}
      title={t("title")}
      subtitle={t("subtitle", { agentName: agent.name })}
      onClose={onClose}
      footer={
        <WizardFooter
          step={state.step}
          repo={state.repo}
          installing={exportCi.isPending}
          installed={!!prUrl}
          onBack={back}
          onContinue={continueStep}
          onInstall={install}
          onDone={onClose}
        />
      }
    >
      <div style={s.body}>
        <div style={s.stepsBar}>
          <ExportWizardSteps step={state.step} labels={labels} />
        </div>
        {state.step === 0 && (
          <TargetStep repo={state.repo} onRepoChange={(repo) => setState((st) => ({ ...st, repo }))} />
        )}
        {state.step === 1 && (
          <PreviewStep
            loading={exportCi.isPending}
            files={files}
            selectedPath={selectedPath}
            onSelect={setSelectedPath}
          />
        )}
        {state.step === 2 && (
          <ConfigureStep
            triggers={state.triggers}
            onToggleTrigger={(key) =>
              setState((st) => ({ ...st, triggers: toggleTrigger(st.triggers, key) }))
            }
            postAs={state.postAs}
            onPostAsChange={(postAs) => setState((st) => ({ ...st, postAs }))}
          />
        )}
        {state.step === 3 && (
          <InstallStep
            action={state.action}
            onActionChange={(action) => setState((st) => ({ ...st, action }))}
            repo={state.repo}
            fileCount={files.length}
            prUrl={prUrl}
          />
        )}
      </div>
    </Modal>
  );
}
