"use client";

import React from "react";
import { useTranslations } from "next-intl";
import { SectionLabel } from "@devdigest/ui";
import { useBrief } from "../../_lib/useBrief";
import { buildRefHref, refLabel } from "../../_lib/briefHelpers";

interface ReviewFocusSectionProps {
  prId: string | null | undefined;
  headSha?: string | null;
  repoFullName?: string | null;
}

const focusItemStyle: React.CSSProperties = {
  display: "flex",
  alignItems: "baseline",
  gap: 6,
  padding: "7px 0",
  borderTop: "1px solid var(--border)",
};

const bulletStyle: React.CSSProperties = {
  color: "var(--text-muted)",
  flexShrink: 0,
  fontSize: 14,
};

const linkStyle: React.CSSProperties = {
  fontSize: 12,
  fontFamily: "var(--font-mono, monospace)",
  color: "var(--accent-text)",
  textDecoration: "none",
  flexShrink: 0,
};

const separatorStyle: React.CSSProperties = {
  color: "var(--text-muted)",
  flexShrink: 0,
};

const whyStyle: React.CSSProperties = {
  fontSize: 13,
  color: "var(--text-secondary)",
  lineHeight: 1.4,
};

const badgeStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  minWidth: 20,
  height: 18,
  padding: "0 6px",
  borderRadius: 9,
  background: "var(--accent-bg)",
  color: "var(--accent-text)",
  fontSize: 11,
  fontWeight: 700,
};

export function ReviewFocusSection({ prId, headSha, repoFullName }: ReviewFocusSectionProps) {
  const t = useTranslations("brief");
  const { data: briefRecord } = useBrief(prId);
  const focusItems = briefRecord?.brief?.review_focus ?? [];

  if (!briefRecord?.brief || focusItems.length === 0) return null;

  return (
    <section>
      <SectionLabel
        icon="ListChecks"
        right={<span style={badgeStyle}>{focusItems.length}</span>}
      >
        {t("briefCard.focusTitle")}
      </SectionLabel>

      <div>
        {focusItems.map((item, i) => (
          <div key={i} style={{ ...focusItemStyle, borderTop: i === 0 ? "none" : focusItemStyle.borderTop }}>
            <span style={bulletStyle}>·</span>
            <a
              href={buildRefHref(item.ref, repoFullName, headSha)}
              style={linkStyle}
              rel="noopener noreferrer"
              target="_blank"
              title={refLabel(item.ref)}
            >
              {refLabel(item.ref)}
            </a>
            <span style={separatorStyle}>—</span>
            <span style={whyStyle}>{item.why}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
