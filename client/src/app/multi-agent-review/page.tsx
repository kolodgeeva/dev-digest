"use client";

import { Skeleton } from "@devdigest/ui";
import { AppShell } from "@/components/app-shell";
import { useTranslations } from "next-intl";
import { useMultiAgentReviewRedirect } from "./_lib/useMultiAgentReviewRedirect";

/* Route: /multi-agent-review — the nav item's smart landing page (SPEC-04).
   Redirects to the workspace's most recent multi-agent run if one exists,
   or to the always-fresh Configure-run form (/multi-agent-review/new)
   otherwise. Never renders the Configure form itself — that's a separate
   route so "Configure agents…" / "Run another" can always reach a blank
   form even when a prior run exists. Briefly shows a skeleton while the
   redirect target is resolved. */
export default function MultiAgentReviewLandingPage() {
  const t = useTranslations("multiAgentReview");
  useMultiAgentReviewRedirect();

  return (
    <AppShell crumb={[{ label: t("breadcrumb.root") }]}>
      <div style={{ padding: "24px 32px", display: "flex", flexDirection: "column", gap: 16 }}>
        <Skeleton height={28} width={420} />
        <Skeleton height={200} />
      </div>
    </AppShell>
  );
}
