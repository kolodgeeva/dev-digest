/* FindingCard — ported from findings.jsx (createElement → TSX).
   Severity icon+label, category, file:line, confidence, markdown rationale +
   suggestion, accept/dismiss actions. Accept/dismiss reflect persisted
   timestamps. */
"use client";

import React from "react";
import { useTranslations } from "next-intl";
import {
  Icon,
  SeverityBadge,
  CategoryTag,
  MonoLink,
  ConfidenceNum,
  Button,
  Markdown,
  Textarea,
  type Severity,
  type Category,
} from "@devdigest/ui";
import type { FindingRecord, FindingActionKind } from "@devdigest/shared";
import { EvalCaseModal } from "@/components/EvalCaseModal";
import { SEV_COLOR, SEV_COLOR_FALLBACK } from "./constants";
import { lineLabel } from "./helpers";
import { githubBlobUrl } from "@/lib/github-urls";
import { s } from "./styles";

export function FindingCard({
  f,
  focused,
  autoFocus,
  defaultExpanded,
  onAction,
  pending,
  repoFullName,
  headSha,
  onCreateEvalCase,
  evalCasePending,
  evalCaseDone,
  agentId,
  agentName,
}: {
  f: FindingRecord;
  focused?: boolean;
  /** Deep-linked target (?finding): expand and scroll this card into view on mount. */
  autoFocus?: boolean;
  defaultExpanded?: boolean;
  onAction?: (action: FindingActionKind, reply?: string) => void;
  pending?: boolean;
  repoFullName?: string | null;
  headSha?: string | null;
  /** LEGACY direct-create path (pre-modal) — kept only as a fallback for
   *  callers that haven't threaded `agentId` through yet. Omitted entirely
   *  (not just disabled) when there's no owning agent to create the case
   *  under — the parent only passes this once `agentId` is known. */
  onCreateEvalCase?: () => void;
  evalCasePending?: boolean;
  evalCaseDone?: boolean;
  /** The owning agent (SPEC-03 AC-21/35) — when present, "Turn into eval
   *  case" opens `EvalCaseModal` pre-filled from this finding instead of
   *  creating directly. `agentName` is display-only (modal subtitle). */
  agentId?: string | null;
  agentName?: string;
}) {
  const t = useTranslations("prReview");
  const [expanded, setExpanded] = React.useState(defaultExpanded ?? false);
  const [showEvalModal, setShowEvalModal] = React.useState(false);
  const [savedEvalCase, setSavedEvalCase] = React.useState(false);
  const [showReplyBox, setShowReplyBox] = React.useState(false);
  const [replyText, setReplyText] = React.useState("");
  const [replySent, setReplySent] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    if (!autoFocus) return;
    setExpanded(true);
    rootRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [autoFocus]);
  const sevColor = SEV_COLOR[f.severity] ?? SEV_COLOR_FALLBACK;
  const fileHref =
    repoFullName && headSha
      ? githubBlobUrl(repoFullName, headSha, f.file, f.start_line, f.end_line)
      : undefined;
  const accepted = !!f.accepted_at;
  const dismissed = !!f.dismissed_at;
  const muted = accepted || dismissed;

  return (
    <div ref={rootRef} data-finding-id={f.id} style={{ ...s.card(!!focused, sevColor, muted), scrollMarginTop: 72 }}>
      <div onClick={() => setExpanded((e) => !e)} style={s.header}>
        <div style={s.badgeWrap}>
          <SeverityBadge severity={f.severity as Severity} compact />
        </div>
        <div style={s.headerMain}>
          <div style={s.titleRow}>
            <span style={s.title(muted, dismissed)}>{f.title}</span>
            <CategoryTag category={f.category as Category} />
            {accepted && <span style={s.acceptedTag}>{t("finding.accepted")}</span>}
            {dismissed && <span style={s.dismissedTag}>{t("finding.dismissed")}</span>}
          </div>
          <div style={s.metaRow}>
            <MonoLink href={fileHref}>
              {f.file}:{lineLabel(f)}
            </MonoLink>
            <ConfidenceNum value={f.confidence} />
          </div>
        </div>
        <Icon.ChevronDown size={16} style={s.chevron(expanded)} />
      </div>

      {expanded && (
        <div style={s.body}>
          <div style={s.prose}>
            <Markdown>{f.rationale}</Markdown>
          </div>
          {f.suggestion && (
            <div style={s.suggestionWrap}>
              <div style={s.suggestionLabel}>{t("finding.suggestedFix")}</div>
              <div style={s.prose}>
                <Markdown>{f.suggestion}</Markdown>
              </div>
            </div>
          )}

          <div style={s.actions}>
            <Button
              kind="secondary"
              size="sm"
              icon="Check"
              disabled={pending}
              active={accepted}
              onClick={() => onAction?.("accept")}
            >
              {t("finding.accept")}
            </Button>
            <Button
              kind="ghost"
              size="sm"
              icon="X"
              disabled={pending}
              active={dismissed}
              onClick={() => onAction?.("dismiss")}
            >
              {t("finding.dismiss")}
            </Button>
            {muted && (agentId || onCreateEvalCase) && (
              <Button
                kind="ghost"
                size="sm"
                icon={evalCaseDone || savedEvalCase ? "Check" : "FlaskConical"}
                disabled={evalCasePending || evalCaseDone || savedEvalCase}
                onClick={() => {
                  // AC-21 (revised): open the modal pre-filled from this
                  // finding instead of creating directly. Fall back to the
                  // legacy direct-create only when no owning agent id was
                  // threaded through (no data to build the modal with).
                  if (agentId) setShowEvalModal(true);
                  else onCreateEvalCase?.();
                }}
              >
                {evalCaseDone || savedEvalCase ? t("finding.evalCaseAdded") : t("finding.addEvalCase")}
              </Button>
            )}
            <Button
              kind="ghost"
              size="sm"
              icon={replySent ? "Check" : "MessageSquare"}
              disabled={pending || showReplyBox}
              onClick={() => setShowReplyBox(true)}
            >
              {t("finding.replyToAuthor")}
            </Button>
            {/* Learn — non-functional stub (SPEC-04 AC-25): no Memory write. */}
            <Button kind="ghost" size="sm" icon="Brain" disabled>
              {t("finding.learn")}
            </Button>
          </div>

          {showReplyBox && (
            <div style={s.composer}>
              <Textarea
                value={replyText}
                onChange={setReplyText}
                placeholder={t("finding.replyPlaceholder")}
                rows={3}
              />
              <div style={s.composerActions}>
                <Button
                  kind="primary"
                  size="sm"
                  disabled={pending || !replyText.trim()}
                  onClick={() => {
                    onAction?.("reply", replyText);
                    setReplySent(true);
                    setShowReplyBox(false);
                    setReplyText("");
                  }}
                >
                  {t("finding.sendReply")}
                </Button>
                <Button
                  kind="ghost"
                  size="sm"
                  onClick={() => {
                    setShowReplyBox(false);
                    setReplyText("");
                  }}
                >
                  {t("finding.cancel")}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {showEvalModal && agentId && (
        <EvalCaseModal
          owner={{ kind: "agent", id: agentId }}
          ownerLabel={agentName}
          mode={{ kind: "from-finding", finding: f }}
          onSaved={() => setSavedEvalCase(true)}
          onClose={() => setShowEvalModal(false)}
        />
      )}
    </div>
  );
}
