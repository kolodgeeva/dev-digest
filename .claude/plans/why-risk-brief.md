# Why+Risk Brief (PrBriefCard) — Implementation Plan

> Spec: `specs/2026-07-04-why-risk-brief.md` (**SPEC-02**, approved). L05.
> Mode: **MULTI-AGENT** — 4 non-overlapping file-ownership slices (A → B ∥ C → D).
> Authored inline (the implementation-planner agent hit the account session limit before
> producing output; this plan was written directly against verified code).

## Context

**Why.** A reviewer opening a PR must assemble "what/why/how-risky/what-to-read-first" in
their head from four separate panels (Intent, Blast, Smart Diff, findings). The Why+Risk
Brief produces that one-glance answer with **one structured LLM call** over already-computed
artifacts and renders it as `PrBriefCard` at the top of the Overview tab.

**What.** `GET /pulls/:id/brief` (cached-or-null, **zero LLM**) + `POST /pulls/:id/brief/recompute`
(**exactly one** structured call), mirroring the `intent` module's read-vs-recompute split.
Output `RiskBrief { what, why, risk_level, risks[], review_focus[] }`; every risk/focus ref is
**grounded** against the repo (dropped if it doesn't resolve). Assembled from stored intent +
blast summary + Smart-Diff group stats + linked issue + Context-Folder specs — **never raw
diff bodies**. Cached per-PR, manual **regenerate** only.

**Outcome.** Reviewers see a verdict-coloured brief card with a "READ THESE FIRST" focus list
(clickable `file:line` links), concrete risks, a single-call cost/token readout, and
display-only review-run score/findings — before reading a line of diff.

### Confirmed decisions (from SPEC-02 — do not re-litigate)
- **Routes:** `GET …/brief` (no LLM) + `POST …/brief/recompute` (one LLM call, rate-limited),
  inline Zod response envelopes `.parse()`d at the route (intent/blast precedent).
- **Contract `RiskBrief`** — NEW name, distinct from the existing composed vendored `PrBrief`
  (`brief.ts`). `RiskLevel = 'approve' | 'comment' | 'request_changes'` → **green / amber / red**.
- **Grounding = file/endpoint EXISTS in the repo** (allows refs outside the diff, unlike
  `groundFindings` which needs a diff-hunk hit). Fail **closed** when the source is unavailable;
  drop + record dropped refs.
- **No diff `+/-` bodies** as input; per-source char/token caps like intent's
  `MAX_FILE_CHARS`/`MAX_TOTAL_CHARS`.
- **Untrusted** issue + spec text wrapped via `wrapUntrusted` under the brief system guard;
  LLM output rendered escaped; every link built from the grounded ref (no `javascript:`/external).
- **Best-effort degrade** — never trigger intent/blast, never block; record `missing_inputs`.
- **Model default (user-approved):** flip `risk_brief` from `openai/gpt-4.1` →
  `openrouter` / `deepseek/deepseek-v4-flash`.
- **Display-only** review-run "N findings · M blockers" + numeric PR SCORE ring: the card
  reads EXISTING review data; the brief LLM call does not produce them; greyed/omitted when no
  review has run.

### Verified code facts (checked while planning)
- `reviewRepo` persistence lives in `server/src/modules/reviews/repository.ts` (delegates to
  `repository/pull.repo.ts`): `getPull`, `getPrFiles`, `getIntent`, `upsertIntent` — **mirror
  these for the brief** (`getBrief`/`upsertBrief`).
- **A `pr_brief` table already exists but is UNUSED** — `server/src/db/schema/reviews.ts:57`
  (`{ prId (PK), json }`), only exported in `schema.ts`, never read/written. **Decision:**
  repurpose it for `RiskBrief` and **add** `head_sha`, `cost` (jsonb), `computed_at` columns
  (see Slice B / Open risk R1).
- `intent` persists via `pr_intent` table (`reviews.ts:48`) — the shape precedent.
- Modules register **statically** in `server/src/modules/index.ts` (one import + one entry).
- `container` exposes `reviewRepo`, `repoIntel`, `projectContext`, `github`, `git` getters.
  Blast/Smart-Diff have **no container accessor** — services are `new`'d per use
  (`new BlastService(container)`, `new SmartDiffService(container)`); the brief service does the
  same. `SmartDiffService.build(workspaceId, prId) → SmartDiff` (has `groups[]`).
- `ProjectContext` port (SPEC-01) — `container.projectContext` with `listDocuments` /
  `resolveForRun` reads Context-Folder specs from the clone, path-safe + best-effort.
- Vendored `@devdigest/shared` is mirrored in **both** `server/src/vendor/shared/**` and
  `client/src/vendor/shared/**`; the intent-layer plan edited both copies + `client/src/lib/
  feature-models.ts`. Follow that precedent (sync all mirrors) — see Open risk R2.
- Client Overview tab: `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/
  OverviewTab.tsx`; sibling cards `IntentCard/`, `VerdictBanner/`.

---

## Slices (non-overlapping file ownership — safe to parallelize)

### Slice A — Contracts & model-default (LANDS FIRST; blocks B & C)
**Owns:** the shared contract + feature-model registry, in every mirror.
- `server/src/vendor/shared/contracts/brief.ts` — add, alongside the existing `PrBrief`:
  `RiskLevel` (`z.enum(['approve','comment','request_changes'])`), `BriefRef`
  (`{ file, line: number|null, endpoint: string|null }`), `BriefFocusItem` (`{ ref, why }`),
  `BriefRisk` (`{ title, explanation, severity, ref }` — reuse the vendored `RiskSeverity`),
  and `RiskBrief` (`{ what, why, risk_level, risks[], review_focus[] }`). Export the route
  envelopes `GetBriefResponse` — the **record shape**, NOT the bare artifact:
  `{ brief: RiskBrief, head_sha, computed_at, cost:{tokens_in,tokens_out,usd}, missing_inputs[] }
  .nullable()` (the card needs `head_sha` for the AC-25 stale indicator and `cost` for a
  reload-surviving AC-20 readout — amends SPEC-02 Contracts §3, review 2026-07-04) — and
  `RecomputeBriefResponse`
  (`{ brief, cost:{tokens_in,tokens_out,usd}, grounding:{kept,dropped[]}, missing_inputs[] }`).
- `client/src/vendor/shared/contracts/brief.ts` — mirror exactly.
- `server/src/vendor/shared/contracts/platform.ts` + `client/src/vendor/shared/contracts/
  platform.ts` + `client/src/lib/feature-models.ts` — flip `risk_brief` →
  `defaultProvider:'openrouter'`, `defaultModel:'deepseek/deepseek-v4-flash'`.
- **Skills:** [zod](.claude/skills/zod/SKILL.md).
- **Covers:** AC-3, AC-4, AC-16 (enum), model-default decision. **No** DB/migration here.

### Slice B — Backend brief module (depends on A)
**Owns:** new `server/src/modules/brief/**`, the brief rows of `reviews/repository.ts` +
`repository/pull.repo.ts`, `db/schema/reviews.ts` (prBrief columns) + generated migration,
`modules/index.ts` (registration), `adapters/mocks.ts` (fixture).
- `server/src/modules/brief/routes.ts` — `GET /pulls/:id/brief` (no LLM, returns stored-or-null);
  `POST /pulls/:id/brief/recompute` with `config.rateLimit` (mirror intent). Inline Zod
  envelopes `.parse()`d.
- `server/src/modules/brief/service.ts` — `BriefService`:
  - `get(workspaceId, prId)` → `reviewRepo.getBrief(prId)` or null (**zero LLM**); returns the
    stored **record** (`brief` + `head_sha` + `computed_at` + `cost` + `missing_inputs`), not
    the bare `RiskBrief`, matching `GetBriefResponse`.
  - `recompute(...)` → assemble inputs (all best-effort, record `missing_inputs`):
    stored intent (`reviewRepo.getIntent`), blast (`new BlastService(container).build` /
    `repoIntel.getBlastRadius`), Smart-Diff group **counts** (`new SmartDiffService(container).
    build` → tally `groups[]`), linked issue (`github().getPullRequest(...).linked_issue`),
    Context-Folder specs (`container.projectContext`), **no diff bodies**; char/token caps.
    Build messages (`wrapUntrusted` on issue+specs, a `BRIEF_SYSTEM` guard),
    `resolveAvailableLlm(container, workspaceId, 'risk_brief')`, `llm.completeStructured
    <RiskBrief>({ schemaName:'RiskBrief', … })`. Then **ground** → persist (`head_sha` =
    `pulls.headSha` from the pull row — `db/schema/pulls.ts:20`, `notNull`; R4 resolved) →
    return brief + cost + grounding + missing_inputs.
- `server/src/modules/brief/schemas.ts` — message builder + caps + `BRIEF_SCHEMA='RiskBrief'`
  (mirror `intent/schemas.ts`).
- `server/src/modules/brief/grounding.ts` — keep a `BriefRef` iff its **file exists in the
  clone** (`container.git.readFile`/repo-intel); endpoint refs are grounded by their
  **containing file's existence** too — repo-intel exposes endpoints only as per-file facts
  (`getFactsForFiles`, `repo-intel/repository.ts:533`), there is NO repo-wide endpoint list,
  and adding one would touch files this slice doesn't own (R3 resolved: fallback committed,
  review 2026-07-04). Else drop + record reason; **fail closed** if the source is unavailable
  (precedent: `reviewer-core` `grounding.ts` keep/drop shape). **Dedupe lives here** (EC-12):
  after keep/drop, dedupe each list by ref key — not in the client.
- `server/src/db/schema/reviews.ts` — extend `prBrief` with `headSha`, `cost` (jsonb),
  `computedAt`, and `missingInputs` (jsonb) — persisted so AC-11's record survives reload and
  `GET` can return it; then `cd server && pnpm db:generate` (never hand-edit migrations).
- `server/src/modules/reviews/repository.ts` + `repository/pull.repo.ts` — `getBrief`/
  `upsertBrief`.
- `server/src/modules/index.ts` — import + register `brief`.
- `server/src/adapters/mocks.ts` — add `'RiskBrief'` to `MockLLMProvider.structuredBySchema`
  (hermetic tests need it).
- **Skills:** [onion-architecture](.claude/skills/onion-architecture/SKILL.md),
  [fastify-best-practices](.claude/skills/fastify-best-practices/SKILL.md),
  [drizzle-orm-patterns](.claude/skills/drizzle-orm-patterns/SKILL.md),
  [zod](.claude/skills/zod/SKILL.md), [security](.claude/skills/security/SKILL.md).
- **Covers:** AC-1, AC-2, AC-3, AC-4, AC-5, AC-6, AC-7, AC-8, AC-9, AC-10, AC-11, AC-12, AC-13,
  AC-14, AC-23, AC-25; EC-1..13. **Read `server/INSIGHTS.md` first.**

### Slice C — Client PrBriefCard + Overview wiring (depends on A; can mock the API)
**Owns:** new `…/pulls/[number]/_components/PrBriefCard/**`, a data hook under
`…/pulls/[number]/_lib/`, and the insertion edit in `OverviewTab/OverviewTab.tsx`.
- `PrBriefCard/PrBriefCard.tsx` — verdict headline + **colour** from `risk_level` (AC-16),
  what/why prose (AC-15), **regenerate** control (single-flight + pending, AC-19), single-call
  **cost/token** readout (AC-20), **"READ THESE FIRST"** focus list with clickable `file:line`
  links + **count badge** (AC-17), `risks[]` rendered **inside the card** with links (AC-18),
  empty/generate state when no brief (AC-21), and **display-only** review-run "N findings ·
  M blockers" + numeric **PR SCORE ring** read from existing review data — source:
  `reviewRepo.listRunsForPull` → `RunSummary.score` + findings counts, already fetched by the
  PR page (R5 resolved) — greyed/omitted when no review has run (AC-24). A **"may be stale —
  regenerate"** indicator when the record's `head_sha` differs from the PR's current head sha,
  never auto-recomputing (AC-25). All refs → safe repo-relative links only (AC-22).
- `_lib/useBrief.ts` — TanStack Query `GET …/brief` returning the **record shape**
  (`{ brief, head_sha, computed_at, cost, missing_inputs } | null` per Slice A) + recompute
  mutation (invalidate on success).
- `OverviewTab/OverviewTab.tsx` — render `PrBriefCard` **above** the IntentCard+BlastCard row.
- **Skills:** [frontend-architecture](.claude/skills/frontend-architecture/SKILL.md),
  [react-best-practices](.claude/skills/react-best-practices/SKILL.md),
  [next-best-practices](.claude/skills/next-best-practices/SKILL.md).
- **Covers:** AC-15..22, AC-24, AC-25. **Read `client/INSIGHTS.md` first.**

### Slice D — Tests (depends on B + C)
**Owns:** test files only (co-located `*.test.ts(x)` + `brief.it.test.ts` + one e2e spec
under `e2e/`).
- Backend unit (`brief/service.test.ts`, `brief/grounding.test.ts`): grounding keep/drop +
  fail-closed (AC-8/9/10, EC-4/5/6/9), no-diff-bodies (AC-6/7), untrusted-injection no-op
  (AC-13/14, EC-7), best-effort degrade + `missing_inputs` (AC-11/12, EC-2/3), zero-LLM on read
  / one-call on recompute (AC-1/23), dedupe (EC-12), caps (EC-11), call-failure no partial
  persist (EC-13).
- Backend IT (`brief.it.test.ts`): `GET` cached/null, `POST` persists + returns cost, rate-limit
  (AC-1..5, AC-25 staleness/head_sha).
- Client RTL (`PrBriefCard.test.tsx`): verdict colour (AC-16), focus list + badge + safe links
  (AC-17/22), risks inside card (AC-18), regenerate single-flight/pending (AC-19), cost readout
  (AC-20), empty state (AC-21), display-only ring when no review (AC-24), stale indicator when
  record `head_sha` ≠ PR head + no auto-recompute (AC-25).
- Browser e2e (new spec under `e2e/`, deterministic, no LLM — **read `e2e/README.md` first**):
  Overview tab renders `PrBriefCard` with the what/why prose and risk level from a seeded brief
  (AC-15 — SPEC-02 marks it `verify: e2e`; review 2026-07-04 found no slice owned it).
- **Skills:** [react-testing-library](.claude/skills/react-testing-library/SKILL.md) (client);
  backend Vitest per `server/INSIGHTS.md`; e2e per `e2e/README.md`.

---

## Ordering & dependencies
1. **Slice A first** — contracts + model default must land before B and C compile against them.
2. **Slices B and C in parallel** after A (C can render against the typed contract while B
   builds the API; C's hook targets the agreed envelopes).
3. **Slice D** after B and C are functional.

All slices end by running the **pr-self-review** gate on their own diff
([pr-self-review](.claude/skills/pr-self-review/SKILL.md)); any CRITICAL finding blocks. Run
`pnpm typecheck` + `pnpm test` per touched package; backend IT via testcontainers.

## Open risks / decisions to confirm at build time
- **R1 — `pr_brief` table reuse.** The existing unused `pr_brief` table is repurposed for
  `RiskBrief` (add `head_sha`/`cost`/`computed_at`). If a future composed `PrBrief` needs that
  table, use a NEW table `pr_risk_brief` instead. Recommendation: **reuse** (it's empty/unused).
- **R2 — vendored "source vs copies".** CLAUDE.md says edit the shared source, not the vendored
  copies — but there is no separate source package in-repo; the intent-layer plan edited both
  `server` and `client` vendored copies (+ `client/src/lib/feature-models.ts`). Slice A follows
  that precedent and **syncs all mirrors**; keep them byte-identical.
- **R3 — endpoint grounding set. RESOLVED (review 2026-07-04):** repo-intel has NO repo-wide
  endpoint list (only per-file facts, `getFactsForFiles`); fallback committed — endpoint refs
  ground by containing-file existence, still fail-closed. See Slice B `grounding.ts`.
- **R4 — head_sha source. RESOLVED (review 2026-07-04):** `pulls.headSha`
  (`db/schema/pulls.ts:20`, `notNull`). Baked into Slice B.
- **R5 — review-run data for the display-only ring (AC-24). RESOLVED (review 2026-07-04):**
  `reviewRepo.listRunsForPull` → `RunSummary.score` + findings counts
  (`modules/reviews/repository.ts:53,95`); already fetched by the PR page. Baked into Slice C;
  omit gracefully if absent.

## Execution
Run `/sdd why-risk-brief` to execute this plan (implement slices → architecture-review + fix →
plan-verify traceability against SPEC-02's AC-1..25).

---

## Review notes (2026-07-04 · Claude Fable 5, `claude-fable-5`)

Plan reviewed against SPEC-02 and the live codebase; **every "verified code fact" above was
grep-confirmed accurate** (`pr_brief` at `reviews.ts:57`, `reviewRepo` methods, `risk_brief`
registry entries, `RiskSeverity`, intent's `rateLimit {max:10, '1 minute'}`, `container.git`/
`projectContext`, `structuredBySchema` in `mocks.ts`). Slice ownership is collision-free and
ordering is sound. **Verdict: good — ready for `/sdd` after the amendments below.**

**Amendments required before implementing — ✅ ALL APPLIED to the slices above (2026-07-04);
kept here as the review record.**
1. **GET envelope (Slice A) — biggest gap, inherited from SPEC-02 Contracts §3.**
   `GetBriefResponse = RiskBrief.nullable()` cannot support AC-25 (staleness needs the stored
   `head_sha` on read) or a reload-surviving AC-20 cost readout (cost only travels in the
   recompute envelope). Change GET to return the record shape:
   `{ brief, head_sha, computed_at, cost } | null`. Prefer also persisting `missing_inputs`
   (and optionally grounding drops) in the row so AC-11's record is durable.
2. **AC-15 is `verify: e2e` in SPEC-02 but no slice owns `e2e/`.** Either add an e2e case to
   Slice D (read `e2e/README.md` first) or explicitly downgrade AC-15 verification to RTL here
   with a stated reason — otherwise plan-verify flags an untraceable AC.
3. **R3 hides an ownership hole.** repo-intel exposes endpoints only as PER-FILE facts
   (`getFactsForFiles`, `repo-intel/repository.ts:533`) — no repo-wide endpoint list exists.
   Either add repo-intel repository/service to Slice B's ownership, or commit now to the
   fallback (ground endpoint refs by containing-file existence; still fail-closed).

**Risks closed by the review (delete/resolve at build time)**
- **R4 resolved:** PR head sha is `pulls.headSha` (`db/schema/pulls.ts:20`, `notNull`).
- **R5 resolved:** score + findings counts come from `reviewRepo.listRunsForPull` →
  `RunSummary.score` (`modules/reviews/repository.ts:53,95`); the client PR page already
  fetches run data.

**Minor:** name where dedupe (EC-12) lives — `grounding.ts`, dedupe by ref key after
keep/drop — so it doesn't drift to the client.
