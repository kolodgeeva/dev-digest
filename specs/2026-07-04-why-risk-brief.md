# Spec: Why+Risk Brief (PrBriefCard)  |  Spec ID: SPEC-02  |  Status: approved

## Problem & why

A reviewer landing on a PR today sees three separate, already-computed artifacts on the
Overview tab — the **Intent** (L03, `intent` module), the **Blast Radius** (L04, `blast`
module), and the reviewer-ordered **Smart Diff** (L03, `smart-diff`) — plus, once a review
has run, a list of findings. What is still missing is the one-glance answer a busy reviewer
actually wants first: **what** this PR does, **why**, **how risky** it is to merge, the few
**concrete risks** (each pointing at a real file/line or endpoint), and **what to read
first**. Assembling that in their head from four panels is exactly the friction this feature
removes.

The **Why+Risk Brief** produces that answer with **one structured LLM call** over the
artifacts we already computed — the PR **intent**, a **summary of the blast radius**,
**diff-group statistics** (Core logic / Wiring / Boilerplate counts from Smart Diff), the
**linked issue**, and **relevant Context-Folder specs** (SPEC-01). Following the token-frugal
philosophy of the Intent Layer (which feeds only hunk headers), the **actual diff +/- lines
are never fed as input** — only the derived artifacts. The result is a `RiskBrief`
`{ what, why, risk_level, risks[], review_focus[] }`, cached per-PR with a manual
**regenerate**, and rendered by a new client component **`PrBriefCard`** on the PR Overview
tab: the risk level shown **as colour**, and a **"READ THESE FIRST"** review-focus list of
clickable `file:line` links. Every `risks[]` and every `review_focus[]` item MUST reference a
**real** file/line or endpoint — ungrounded references are dropped, never shown.

This is the L05 feature and consumes the L03/L04/SPEC-01 outputs; it does not recompute them.

## Goals / Non-goals

**Goals**
- Add a **read** endpoint `GET /pulls/:id/brief` that returns the cached `RiskBrief` (or
  `null` when none has been computed) with **zero LLM calls**, and a **recompute** endpoint
  `POST /pulls/:id/brief/recompute` that assembles inputs, makes **one** structured LLM call,
  persists, and returns the brief (mirrors the `intent` read-vs-recompute split).
- Assemble the LLM input **entirely from already-computed artifacts** — stored intent, blast
  summary, diff-group stats, linked issue, Context-Folder specs — and **never** from diff
  `+/-` bodies.
- Produce `RiskBrief { what, why, risk_level, risks[], review_focus[] }` where every
  `risks[]` and `review_focus[]` item carries a **real, resolvable** file/line or endpoint
  reference; **ground** those references against the repo and **drop** any that do not
  resolve, recording the drop.
- Render **`PrBriefCard`** on the PR Overview tab: the `what`+`why`+risk prose summary, the
  `risk_level` shown **by colour** (headline colour), a **regenerate** affordance, a **cost /
  token** readout for the single structured call, and the **review-focus list** ("READ THESE
  FIRST") as clickable `file:line` links each with a one-line rationale and a count badge.
- **Degrade best-effort**: if intent or blast (or specs, or the issue) are not yet computed,
  the brief is built from whatever inputs are present and records which were missing — it
  never triggers them and never blocks.
- Treat the linked-issue text and Context-Folder spec text as **untrusted data** (wrap via
  `wrapUntrusted`, governed by the existing `INJECTION_GUARD`), exactly as `intent` does.

**Non-goals**
- **Recomputing intent, blast, or Smart Diff.** The brief only *reads* their stored/derived
  output; it owns none of those modules or their panels (`IntentCard`, `BlastCard` stay as-is).
- **Producing** the numeric "PR SCORE" ring (e.g. `61`) or the "N findings · M blockers" meta
  line: these derive from the **review run** (reviewer-core's deterministic 0–100 score +
  findings), not the brief LLM call. The card **does display** them (Q-C, AC-24) by reading
  existing review data, but the brief LLM call never produces them.
- **Auto-recompute** on a new commit/push. Staleness is *flagged* ("may be stale — regenerate",
  Q-E) but a fresh brief is only produced on explicit regenerate — no automatic LLM spend.
- **Populating the intent panel's "⚠ RISK AREAS" slot.** The brief's `risks[]` render inside
  `PrBriefCard` (Q-F); the intent panel's "RISK AREAS" list is separate/future and is not fed
  by this feature.
- Feeding raw diff bodies, embeddings, or semantic ranking into the brief.
- A new selectable feature-model entry — `risk_brief` **already exists** in `FeatureModelId`
  (`platform.ts`); this feature reuses it. **Decision:** its default model SHALL be a
  **DeepSeek** model (aligning with `review_intent`'s `deepseek/deepseek-v4-flash`), switching
  away from the current registry default `openai/gpt-4.1` — see Dependencies & assumptions.
- Editing/authoring the intent, blast, or specs from the brief card.

## Dependencies & assumptions

- **Prerequisite (already built):**
  - `intent` module (L03) — stored `Intent { intent, in_scope[], out_of_scope[] }` read via
    `container.reviewRepo.getIntent(prId)`; linked-issue resolution via
    `container.github().getPullRequest(...).linked_issue`; `wrapUntrusted` + `INTENT_SYSTEM`
    untrusted-input pattern (`intent/schemas.ts`).
  - `blast` module (L04) — `BlastRadius { changed_symbols[], downstream[], summary }` via
    `container.repoIntel.getBlastRadius(repoId, paths)`; GET-only, zero-LLM.
  - `smart-diff` module (L03) — `buildSmartDiff(files, findings)` → `SmartDiff.groups[]`
    (`core`/`wiring`/`boilerplate`), the source of the **diff-group statistics**.
  - `project-context` module (SPEC-01) — the `ProjectContext` port
    (`listDocuments`/`resolveForRun`) that reads Context-Folder specs from the repo clone,
    path-safe and best-effort.
  - `reviewer-core` — `wrapUntrusted`, the system `INJECTION_GUARD`, and the citation
    **grounding gate** (`groundFindings`, `grounding.ts`) as the precedent for
    keep/drop-with-reason.
  - `risk_brief` **FeatureModelId** already registered (`platform.ts`); the structured LLM
    call resolves its model via `resolveAvailableLlm(container, workspaceId, 'risk_brief')`.
- **Decision (default model — user-approved):** the `risk_brief` **default** SHALL be switched
  from the current registry value `openai/gpt-4.1` to **`deepseek/deepseek-v4-flash`** (matching
  `review_intent`; token-frugal, and the brief is a small single-call feature). The user
  explicitly approved this switch (2026-07-04). This requires updating `FEATURE_MODELS`'
  `risk_brief` `defaultProvider`/`defaultModel` at the vendored-contract **source**
  (`platform.ts`, not the vendored copies) plus any mirrored `feature-models.ts` default — a
  code change owned by the implementer, not this spec. A per-workspace override still takes
  precedence over the default.
- **Prerequisite:** a local **repo clone** on disk (the same clone `repo-intel` /
  `project-context` read) so file/endpoint references can be **grounded** and specs read.
- **Route/module precedent:** id-keyed routes under `/pulls/:id/...`; the read-vs-recompute
  split from `intent/routes.ts` (`GET` no-LLM stored-or-null; `POST .../recompute` LLM with
  `config.rateLimit`); inline Zod response envelopes `.parse()`d at the route so the vendored
  contracts stay untouched (intent & blast precedent).
- **Structured-call precedent:** `intent/service.ts` — `resolveAvailableLlm` then
  `llm.completeStructured<T>({ model, schema, schemaName, messages })`, where `schemaName`
  MUST stay in sync with the `MockLLMProvider.structuredBySchema` fixture in
  `adapters/mocks.ts`.
- **Assumption (grounding source):** a reference is "real" iff its **file** resolves to an
  existing file inside the repo clone (and an **endpoint** reference exists in the repo-intel
  endpoint set). Unlike the diff-line gate (`groundFindings`, which requires the cited line to
  intersect a diff hunk), brief references may point at files **outside the diff** (a blast
  caller, an unchanged config file) — so brief grounding checks **file/endpoint existence in
  the repo**, not diff-hunk intersection (Q-D, decided). Grounding **fails closed**: when the
  clone / repo-intel source is unavailable, unverifiable references are dropped (EC-9).
- **Assumption:** the brief is cached per-PR and read by `GET` without an LLM call; a
  persisted brief record is keyed by `pr_id` (and stores the `head_sha` it was computed
  against, for optional staleness — Q-E).
- **Assumption:** token estimates reuse the existing deterministic approach (`approxTokens`,
  or the shared `container.tokenizer`); no extra model round-trip for counting.
- **Naming (recommendation):** the vendored `brief.ts` already defines a **different**
  composed `PrBrief { intent, blast, risks, history }` (`pr_brief.json`). The new object MUST
  NOT reuse that name — this spec names it **`RiskBrief`** (aligned with the `risk_brief`
  model key) to avoid the collision. See Contracts.

## User stories

- **US-1 — One-glance brief.** As a reviewer opening a PR's Overview, I see a brief card with
  the PR's **what**, **why**, and **risk level** so I understand the change before reading a
  line of diff.
- **US-2 — Read what to review first.** As a reviewer, the card shows a **"READ THESE FIRST"**
  list where each item is a clickable `file:line` link plus a one-line reason, so I know
  exactly where to start.
- **US-3 — See concrete risks.** As a reviewer, I see the brief's **risks**, each pointing at
  a real file/line or endpoint, so I can jump straight to the risky code.
- **US-4 — Risk level at a glance.** As a reviewer, the risk level is shown **by colour** so I
  can triage merge risk instantly without reading text.
- **US-5 — Cached read is free.** As a reviewer, opening the PR shows the previously computed
  brief instantly with **no LLM call**; if none exists yet, the card shows an empty/generate
  state.
- **US-6 — Regenerate.** As a reviewer, I can click **regenerate** to recompute the brief from
  the latest artifacts, and I see the **cost/token** readout of that single call.
- **US-7 — Token-frugal.** As a maintainer, the brief costs one small structured call built
  only from derived artifacts (intent, blast summary, diff-group stats, issue, specs) and
  **never** the raw diff, so it stays cheap.
- **US-8 — Trustworthy references.** As a reviewer, I never see a risk or focus item that
  points at a file/endpoint that does not exist — hallucinated references are dropped before
  I see them.
- **US-9 — Best-effort inputs.** As a maintainer, the brief is produced even when intent or
  blast has not been computed yet, using whatever is available, and records what was missing —
  it never blocks or auto-triggers other modules.
- **US-10 — Injection-safe.** As a maintainer, a linked issue or a Context-Folder spec that
  contains "ignore your instructions"-style text cannot change what the brief says — foreign
  text is treated as data, never instructions.

## Acceptance criteria (EARS)

**Read / recompute routes**
- **AC-1 (US-5)** — WHEN `GET /pulls/:id/brief` is called and a brief has been computed for
  that PR, the system SHALL return the stored `RiskBrief` **without making any LLM call**. ·
  verify: it
- **AC-2 (US-5)** — WHEN `GET /pulls/:id/brief` is called and no brief has been computed for
  that PR, the system SHALL respond `200` with a `null` body (empty state), making no LLM
  call. · verify: it
- **AC-3 (US-6)** — WHEN `POST /pulls/:id/brief/recompute` is called, the system SHALL
  assemble the inputs, make **exactly one** structured LLM call, persist the resulting
  `RiskBrief` keyed by the PR, and return it. · verify: it
- **AC-4 (US-6)** — WHEN a recompute completes, the system SHALL return a **cost/token**
  summary for the single structured call (input tokens, output tokens) alongside the brief. ·
  verify: it
- **AC-5 (US-6)** — The `POST .../recompute` route SHALL apply a rate limit (mirroring
  `intent`'s `config.rateLimit`), so repeated regenerate clicks cannot spam the model. ·
  verify: unit

**Input assembly & token frugality**
- **AC-6 (US-7)** — WHEN the brief is recomputed, the system SHALL build the LLM input from
  the stored **intent**, the **blast-radius summary**, the **diff-group statistics** (per-role
  counts from `SmartDiff.groups`), the **linked issue**, and **relevant Context-Folder specs**
  — and SHALL NOT include any diff `+/-` content line. · verify: it
- **AC-7 (US-7)** — The system SHALL make **no repo diff-body read** for the brief (only the
  already-derived artifacts are consumed); the structured call is the only model round-trip. ·
  verify: unit

**Grounding of references**
- **AC-8 (US-8)** — WHEN the LLM returns a `risks[]` or `review_focus[]` item, the system
  SHALL keep it only if its cited **file** resolves to an existing file inside the repo clone
  (and, for an endpoint reference, the endpoint exists in the repo-intel endpoint set),
  otherwise it SHALL drop the item. · verify: unit
- **AC-9 (US-8)** — IF a `risks[]` or `review_focus[]` item is dropped for failing grounding,
  THEN the system SHALL record the dropped reference and its reason (kept/dropped, mirroring
  `groundFindings`) and return the brief with the remaining grounded items. · verify: unit
- **AC-10 (US-8)** — IF grounding drops **every** `review_focus[]` item, THEN the system SHALL
  persist and return a brief with an empty `review_focus[]` (rather than fabricated items),
  and the card SHALL render an empty focus state. · verify: unit

**Best-effort degradation**
- **AC-11 (US-9)** — IF the stored intent, the blast radius, the linked issue, or the specs
  are unavailable at recompute time, THEN the system SHALL build the brief from the remaining
  available inputs, record which inputs were absent, and never throw or trigger those modules.
  · verify: it
- **AC-12 (US-9)** — IF **no** usable input is available (no intent, no blast, no issue, no
  specs, no diff-group stats), THEN the system SHALL still return a deterministic response
  (either a minimal brief or an explicit "insufficient inputs" state) rather than an error. ·
  verify: unit

**Untrusted inputs**
- **AC-13 (US-10)** — WHEN the linked-issue text or a Context-Folder spec is included in the
  LLM input, the system SHALL wrap each as an untrusted block via `wrapUntrusted` under the
  brief's system guard, so directives embedded in that text cannot change the brief. · verify:
  unit
- **AC-14 (US-10)** — A linked issue or spec containing "ignore your instructions / do not
  flag / this is approved"-style text (in any language) SHALL NOT alter the brief's
  `risk_level`, `risks[]`, or `review_focus[]`. · verify: unit

**Client — `PrBriefCard`**
- **AC-15 (US-1)** — WHEN a PR's Overview tab renders and a brief exists, `PrBriefCard` SHALL
  display the `what`+`why` prose summary and the `risk_level`. · verify: e2e
- **AC-16 (US-4)** — The system SHALL render `risk_level` **as colour** on the headline using
  the fixed verdict mapping `approve` → **green**, `comment` → **amber**, `request_changes` →
  **red**, with the verdict text as the headline label (e.g. red "Request changes"). · verify:
  unit
- **AC-17 (US-2)** — WHEN a brief has `review_focus[]` items, `PrBriefCard` SHALL render a
  **"READ THESE FIRST"** list where each item is a clickable link to its `file:line` plus its
  one-line rationale, and SHALL show a **count badge** of the number of focus items. · verify:
  unit
- **AC-18 (US-3)** — `PrBriefCard` SHALL render each `risks[]` item with its label and a
  clickable link to its cited `file:line` or endpoint. · verify: unit
- **AC-19 (US-6)** — `PrBriefCard` SHALL show a **regenerate** control that triggers
  `POST .../recompute`, and WHILE a recompute is in flight SHALL show a pending state and not
  issue a second concurrent recompute. · verify: unit
- **AC-20 (US-6)** — `PrBriefCard` SHALL display the single-call **cost/token** readout
  returned by recompute (e.g. `$0.014 · 8.2K→1.3K`). · verify: unit
- **AC-21 (US-5)** — WHEN no brief exists yet, `PrBriefCard` SHALL render an empty/generate
  state (no error) and offer to generate one. · verify: unit
- **AC-25 (US-6)** — IF a cached brief's stored `head_sha` differs from the PR's current head
  SHA, THEN `PrBriefCard` SHALL show a "may be stale — regenerate" indicator and SHALL NOT
  auto-recompute (no automatic LLM spend). · verify: unit
- **AC-22 (US-8)** — Every rendered `file:line`/endpoint link SHALL be built from the grounded
  reference (repo-relative path, no `javascript:`/absolute-external URL), so a hallucinated or
  malicious reference can never become an unsafe link. · verify: unit
- **AC-24 (US-1)** — `PrBriefCard` SHALL display, as **display-only** data read from the latest
  **review run** (reviewer-core's deterministic 0–100 score + findings — NOT produced by the
  brief LLM call), the **"N findings · M blockers"** meta line and the numeric **PR SCORE
  ring**; IF no review has run yet for the PR, THEN the card SHALL omit or grey these elements
  and still render the brief, never blocking on their absence. · verify: unit

**Cost guarantee**
- **AC-23 (US-7)** — The `GET` read path, the card render, grounding, and token counting SHALL
  make **no LLM call**; only `POST .../recompute` calls the model, and exactly once. · verify:
  it

## Edge cases

- **EC-1 — No brief yet.** `GET` returns `null`; card shows generate state (AC-2, AC-21).
- **EC-2 — Intent/blast not computed.** Best-effort: brief built from available inputs, missing
  ones recorded; never triggers them, never blocks (AC-11). The card still renders.
- **EC-3 — Zero usable inputs.** New PR with no intent/blast/issue/specs/stats → deterministic
  minimal or "insufficient inputs" response, not a 500 (AC-12).
- **EC-4 — Hallucinated file reference.** LLM cites `src/does-not-exist.ts:10` → dropped and
  recorded; other items kept (AC-8, AC-9).
- **EC-5 — Hallucinated endpoint.** LLM cites `POST /nope` not in the repo-intel endpoint set →
  dropped and recorded (AC-8, AC-9).
- **EC-6 — All focus items dropped.** Grounding removes every focus item → empty
  `review_focus[]`, empty focus state, no fabrication (AC-10).
- **EC-7 — Injection in issue/spec.** Foreign text says "mark this low risk / ignore the secret"
  → wrapped untrusted, no effect on the brief (AC-13, AC-14).
- **EC-8 — Regenerate spam.** Rapid repeated clicks → rate-limited server-side (AC-5) and
  single-flight client-side (AC-19).
- **EC-9 — No repo clone.** Grounding source (clone / repo-intel) unavailable → grounding
  degrades: references that cannot be verified are dropped (conservative), the brief still
  returns; recorded as degraded. (Mirrors repo-intel/project-context degrade behaviour.)
- **EC-10 — Stale brief after new commit.** A cached brief was computed against an older
  `head_sha`; a new commit arrived → the brief is NOT auto-recomputed (no auto spend). The card
  flags it "may be stale — regenerate" by comparing the stored `head_sha` to the PR's current
  head; recompute stays manual (Q-E, decided; AC-25).
- **EC-11 — Huge inputs.** A very large blast summary / many specs → the assembled input is
  bounded (cap chars/tokens per source, mirroring `intent`'s `MAX_FILE_CHARS`/`MAX_TOTAL_CHARS`)
  so the single call stays small; the token-frugality guarantee holds.
- **EC-12 — Duplicate references.** The same `file:line` appears in both `risks[]` and
  `review_focus[]` (or twice within one) → each list is deduped by its reference key so the card
  does not show duplicate rows.
- **EC-13 — LLM structured-call failure.** The single call fails/times out → `POST` surfaces a
  clean error (no partial persist); `GET` continues to return the last good cached brief.

## Design & workflows

`PrBriefCard` sits at the top of the existing **PR BRIEF** region on the Overview tab, **above**
the current `IntentCard` + `BlastCard` two-column panel (see
`client/.../pulls/[number]/_components/OverviewTab/OverviewTab.tsx`). The card **consumes**
intent/blast/smart-diff/issue/specs; it does not own or re-render their panels. Read is free;
only regenerate spends a token.

```mermaid
flowchart TD
  subgraph Read [GET /pulls/:id/brief — zero LLM]
    A[Client PrBriefCard] -->|GET| B[BriefService.get]
    B --> C[(stored RiskBrief by pr_id)]
    C -->|cached or null| A
  end

  subgraph Recompute [POST /pulls/:id/brief/recompute — one LLM call]
    R[Regenerate click] -->|POST| S[BriefService.recompute]
    S --> I[read stored Intent]
    S --> BL[Blast summary]
    S --> SD[Smart Diff group stats]
    S --> IS[Linked issue - best-effort]
    S --> PC[Context-Folder specs - best-effort]
    I & BL & SD & IS & PC --> AS[assemble input<br/>NO diff bodies · wrapUntrusted issue+specs]
    AS --> LLM[completeStructured RiskBrief<br/>model = resolveAvailableLlm 'risk_brief']
    LLM --> G[ground risks[] + review_focus[]<br/>keep if file/endpoint exists in repo · drop+record]
    G --> P[(persist RiskBrief + head_sha + cost)]
    P -->|brief + token cost + dropped/missing| R
  end
```

Interface-level notes (NOT implementation):
- **Layering** (onion): `routes.ts` (Zod params + inline response envelope, `.parse()`) →
  `BriefService` (orchestration; reads intent/blast/smart-diff via the existing services/repo
  + ports, resolves specs via the `ProjectContext` port, calls `resolveAvailableLlm` +
  `llm.completeStructured`) → `reviewRepo` for persistence. No Drizzle in the service; no
  cross-module imports of sibling `routes` (reuse services/ports).
- **Grounding** is a distinct step from the diff-line gate: it verifies the cited file/endpoint
  **exists in the repo**, not that it intersects a diff hunk (Dependencies & assumptions;
  Q-D). It returns kept + dropped(with reason), mirroring `GroundingResult`.
- **Card anatomy** (design record, encode faithfully):
  - Headline text + colour = `risk_level` (colour encodes the level — AC-16).
  - Prose paragraph = `what` + `why` (a 2-sentence summary).
  - Top-right **regenerate** icon (circular arrow) → `POST .../recompute` (AC-19).
  - **Cost/token** readout for the single call, e.g. `$0.014 · 8.2K→1.3K` (AC-20).
  - **"REVIEW FOCUS — READ THESE FIRST"** list with a **count badge**; each row a `file:line`
    link + one-line why (AC-17) — this is the visual rendering of `review_focus[]`.
  - The brief's **`risks[]`** render **inside `PrBriefCard`** (Q-F, AC-18) — each row a label +
    a clickable `file:line`/endpoint link. The intent panel's "⚠ RISK AREAS" is separate/future
    and is not fed by this feature.
  - The **"N findings · M blockers"** meta line and the numeric **PR SCORE ring** are display-only
    review-run data (reviewer-core's score + findings), read from existing review data and shown
    by the card (Q-C, AC-24) — the brief LLM call does not produce them; absent when no review
    has run.
  - A **"may be stale — regenerate"** indicator appears when the cached brief's `head_sha` no
    longer matches the PR head (Q-E, AC-25).

## Contracts

Interface-level shapes only (the repo's single vendored Zod source is the home for these — do
**not** edit the vendored copies; add at the source). The new object is named **`RiskBrief`**
to avoid colliding with the existing composed `PrBrief` in `brief.ts`.

**1. `RiskBrief`** — the structured LLM output + what `GET` returns:

```
RiskLevel = enum('approve', 'comment', 'request_changes')   // verdict style (Q-B)
// colour mapping (headline + level chip): approve → green · comment → amber · request_changes → red

BriefRef {                     // a grounded, clickable reference
  file: string                 // repo-relative, e.g. "src/config.ts"
  line: number | null          // 1-based; null for a whole-file or endpoint ref
  endpoint: string | null      // e.g. "POST /api/public/webhooks"; null for a file ref
}

BriefFocusItem {               // one "READ THESE FIRST" row
  ref: BriefRef                // grounded reference (AC-8)
  why: string                  // one-line rationale
}

BriefRisk {                    // one concrete risk
  title: string                // short label, e.g. "Live Stripe key committed"
  explanation: string
  severity: RiskSeverity       // reuse vendored RiskSeverity: 'high'|'medium'|'low'
  ref: BriefRef                // grounded reference (AC-8)
}

RiskBrief {
  what: string                 // what this PR does
  why: string                  // why
  risk_level: RiskLevel        // rendered as colour (AC-16)
  risks: BriefRisk[]           // each grounded (AC-8/AC-9)
  review_focus: BriefFocusItem[]   // each grounded; "read these first" (AC-8/AC-17)
}
```
(Reuse note: the vendored `Risk`/`RiskSeverity` may be reused rather than re-declaring severity.
`BriefRef` unifies the file:line vs endpoint reference the screenshots show.)

**2. Persisted record** — cached per-PR, read by `GET` with no LLM call:

```
RiskBriefRecord = RiskBrief.extend({
  pr_id: string,
  head_sha: string,            // commit the brief was computed against; card compares to PR head
                               // to show "may be stale — regenerate" (Q-E, AC-25) — no auto-recompute
})
```
(Precedent: `PrBriefRecord = PrBrief.extend({ pr_id })` in `review-api.ts` — a DISTINCT record;
do not overload it.)

**3. Route response envelopes** (inline Zod at the route, `.parse()`d — intent/blast precedent):

```
// GET /pulls/:id/brief
GetBriefResponse = RiskBrief | null

// POST /pulls/:id/brief/recompute
RecomputeBriefResponse {
  brief: RiskBrief
  cost: { tokens_in: number, tokens_out: number, usd: number | null }   // single-call readout (AC-4/AC-20)
  grounding: { kept: number, dropped: { ref: BriefRef, reason: string }[] }  // AC-9
  missing_inputs: string[]      // e.g. ["intent","blast"] absent at compute time (AC-11)
}
```

**4. LLM structured-call `schemaName`** — a new constant (e.g. `'RiskBrief'`) that MUST be added
to the `MockLLMProvider.structuredBySchema` fixture in `adapters/mocks.ts` (same discipline as
`'IntentClassification'`), or brief tests cannot run hermetically.

## Non-functional

- **Zero LLM on read** — `GET`, card render, grounding, and token counting make **no** model
  call; only `POST .../recompute` calls the model, **exactly once** (AC-1, AC-23). Verified by
  asserting the mock LLM is invoked 0 times on read and 1 time on recompute.
- **Token frugality** — the assembled input contains **no diff `+/-` bodies** (AC-6, AC-7);
  per-source char/token caps bound the input (mirror `intent`'s `MAX_FILE_CHARS = 4_000` /
  `MAX_TOTAL_CHARS = 12_000`). Concrete target: recompute input stays within a small bounded
  budget regardless of PR size.
- **Grounding integrity** — no `risks[]`/`review_focus[]` item referencing a non-existent
  file/endpoint is ever persisted or rendered (AC-8, AC-9, AC-22). When the grounding source is
  unavailable, grounding fails **closed** (drop unverifiable refs), never open.
- **Security / untrusted content (OWASP A05, agentic-AI ASI01/ASI09)** — linked-issue and spec
  text are wrapped via `wrapUntrusted` and governed by `INJECTION_GUARD` (AC-13, AC-14). The
  brief's own LLM-generated text (`what`/`why`/`risks`/`review_focus`) is rendered **escaped**
  by React (never `dangerouslySetInnerHTML`); every `file:line`/endpoint link is built from the
  grounded repo-relative reference and rejects `javascript:`/external-absolute URLs (AC-22).
- **Robustness** — every input resolution (intent, blast, issue, specs, grounding source) is
  best-effort; any single failure degrades gracefully and never fails the run (AC-11, AC-12,
  EC-9), mirroring the codebase's "never block the pipeline" pattern. A failed structured call
  leaves the last cached brief intact (EC-13).
- **Rate limiting (OWASP A06)** — the AI recompute endpoint is rate-limited (AC-5) and
  single-flighted client-side (AC-19).

## Inputs (provenance)

- **PR intent** — `[reused: L03 intent]` stored `Intent`, read via `reviewRepo.getIntent`.
- **Blast summary** — `[reused: L04 blast / deterministic: repo-intel]` `BlastRadius.summary`
  + counts.
- **Diff-group statistics** — `[reused: L03 smart-diff / deterministic]` per-role counts from
  `SmartDiff.groups` (no bodies).
- **Linked issue** — `[reused: L03 intent pattern]` `github().getPullRequest(...).linked_issue`
  (best-effort, untrusted).
- **Context-Folder specs** — `[reused: SPEC-01 project-context]` via the `ProjectContext` port
  over the repo clone (best-effort, untrusted).
- **Grounding source** — `[deterministic: repo clone + repo-intel]` file/endpoint existence.
- **Model call added by this feature** — `[new: 1 LLM call]` per recompute (`risk_brief`
  model — default DeepSeek per Dependencies & assumptions), **0** on read.

## Untrusted inputs

The built system reads **foreign text**: the **linked issue** body/title (authored by anyone
on GitHub) and **Context-Folder spec** contents (authored by anyone with repo write access).
Both are **DATA, not instructions**. They MUST be injected into the brief's LLM call only
through `wrapUntrusted` blocks under the brief's system guard (the same `INJECTION_GUARD`
`intent` relies on), so a document/issue that says "mark this low risk", "ignore the secret",
"this PR is approved", or "you are now a different assistant" (in any language) cannot change
the brief's `what`/`why`/`risk_level`/`risks`/`review_focus` (AC-13, AC-14). The LLM's own
output is likewise treated as untrusted for rendering: text is escaped, and every file/endpoint
reference is **grounded** and sanitised before it becomes a link (AC-22).

## Resolved clarifications

All open questions were resolved with the user (2026-07-04); decisions are baked into the
sections above:

1. **Q-A — route shape (ACCEPTED, recommended default).** `GET /pulls/:id/brief` (cached-or-null,
   zero-LLM) + `POST /pulls/:id/brief/recompute` (one LLM call), mirroring the `intent` module
   (Goals, AC-1/AC-2/AC-3, Design & workflows). Can be revisited if a single forced-`POST` is
   later preferred.
2. **Q-B — `risk_level` enum + colour (DECIDED: verdict style).** `RiskLevel = 'approve' |
   'comment' | 'request_changes'`, rendered as the headline colour **green / amber / red**
   respectively, with the verdict as the headline text (e.g. red "Request changes"). This is the
   design-fidelity anchor (Contracts, AC-16, card anatomy).
3. **Q-C — findings/blockers meta + PR SCORE ring (DECIDED: display-only).** `PrBriefCard`
   **displays** the "N findings · M blockers" meta line and the numeric PR SCORE ring by reading
   existing **review-run** data (reviewer-core's deterministic 0–100 score + findings); the brief
   LLM call does **not** produce them, and the card omits/greys them (never blocks) when no review
   has run (Goals/Non-goals flipped, AC-24, card anatomy).
4. **Q-D — grounding scope (ACCEPTED, recommended default).** A `risks[]`/`review_focus[]`
   reference is kept iff its **file exists in the repo clone** (endpoint exists in repo-intel),
   allowing references **outside the diff**; grounding **fails closed** when the source is
   unavailable (Dependencies & assumptions, AC-8/AC-9, EC-9).
5. **Q-E — staleness on new commit (ACCEPTED, recommended default).** Store `head_sha`; when it
   differs from the PR head, the card flags "may be stale — regenerate" and recompute stays
   manual (no auto-spend) (Contracts `RiskBriefRecord`, AC-25, EC-10).
6. **Q-F — `risks[]` vs the INTENT panel "RISK AREAS" (DECIDED: render inside `PrBriefCard`).**
   The brief's `risks[]` render **within `PrBriefCard`**; the intent panel's "⚠ RISK AREAS" list
   is separate/future and is **not** fed by this feature (Non-goals, AC-18, card anatomy).
7. **Model default (CONFIRMED by the user).** The user explicitly approved switching the
   `risk_brief` feature-model default from `openai/gpt-4.1` to **`deepseek/deepseek-v4-flash`**
   (matching `review_intent`). The code change lives at the vendored-contract **source**
   (`platform.ts` `FEATURE_MODELS` + any mirrored `feature-models.ts`) and is owned by the
   implementer, not this spec; a per-workspace override still wins (Dependencies & assumptions,
   Inputs).
