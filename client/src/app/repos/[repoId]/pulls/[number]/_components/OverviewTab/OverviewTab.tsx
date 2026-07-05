"use client";

import React from "react";
import { SectionLabel } from "@devdigest/ui";
import { IntentCard } from "../IntentCard";
import { BlastCard } from "../BlastCard";
import { PrBriefCard } from "../PrBriefCard";
import { ReviewFocusSection } from "../ReviewFocusSection";
import { s } from "./styles";

interface OverviewTabProps {
  prBody: string | null | undefined;
  prId: string | null | undefined;
  /** owner/repo — forwarded to BlastCard and PrBriefCard for GitHub blob deep-links. */
  repoFullName?: string | null;
  /** PR head SHA — forwarded to BlastCard / PrBriefCard so links pin to the right revision. */
  headSha?: string | null;
}

export function OverviewTab({ prBody, prId, repoFullName, headSha }: OverviewTabProps) {
  return (
    <>
      {/* Why+Risk Brief sits above the Intent + Blast two-column panel (SPEC-02). */}
      <PrBriefCard prId={prId} headSha={headSha} repoFullName={repoFullName} />

      {/* Two-column panel: Intent beside Blast Radius */}
      <div style={s.panelRow}>
        <div style={s.panelCol}>
          <IntentCard prId={prId} />
        </div>
        <div style={s.panelCol}>
          <BlastCard prId={prId} repoFullName={repoFullName} headSha={headSha} />
        </div>
      </div>

      {/* Review Focus — Read These First: shown below Intent+Blast when brief exists (SPEC-02). */}
      <ReviewFocusSection prId={prId} headSha={headSha} repoFullName={repoFullName} />

      {prBody && (
        <section>
          <SectionLabel icon="MessageSquare">Description</SectionLabel>
          <div style={s.descriptionBox}>{prBody}</div>
        </section>
      )}
    </>
  );
}
