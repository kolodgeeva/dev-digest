# Implementation Plan — Eval Pipeline (reopened)

**Spec: SPEC-03 — `specs/2026-07-07-eval-pipeline.md`** (Status: draft — reopened 2026-07-11 after design review).
Design targets: `specs/design/eval-pipeline/` (indexed by its `README.md`).

## 1. Goal

Close the gap between the shipped first pass of the Eval Pipeline and its intended design. The
pipeline already creates cases from findings, runs an agent against its frozen set, scores
recall/precision/citation_accuracy in code (zero LLM in scoring), and persists batches. This
revision adds: a **case-edit** endpoint + manual case authoring + **single-case run**; a
**breaking `expected_output` shape change** from the retired single-region `EvalExpectation`
union to a canonical **`ExpectedFinding[]`** array (with a read-time normalize shim for legacy
rows, no data migration); **skill-owned eval sets** end-to-end (generalizing the eval module's
hardcoded `owner_kind='agent'`); and five new/ reworked UI surfaces — `EvalCaseModal`, the
reworked Agent-Editor **Evals** tab, a `SkillEditor` **Evals** tab, and the workspace-level
`/eval` dashboard + `/eval/[agentId]` detail (with a Compare-runs modal).

## 2. Requirement check

- **Verified** the whole spec (910 lines, two 2026-07-11 revision rounds) and traced every
  `AC-N` to a task (§8). All `[NEEDS CLARIFICATION]` items were resolved in the spec's
  Decisions log; no open spec questions remain.
- **Confirmed by the feature owner** (three planner recommendations + one default):
  1. **Execution mode = multi-agent**: Slice A (backend, owns `server/**`) ‖ Slice B (frontend,
     owns `client/**`).
  2. **Skill run batches**: generalize `eval_run_batches` to `owner_kind`/`owner_id`
     (`agent_id` nullable) via **one new migration** (`pnpm db:generate`); skill run history is
     first-class, symmetric to agents.
  3. **`/eval` nav**: add a left-sidebar entry — edit vendored `client/src/vendor/ui/nav.ts`
     + a `nav.eval` label in every locale's `shell.json`.
  4. **Bare-skill run model resolution**: resolve provider/model via
     `resolveFeatureModel(container, workspaceId, …)` rather than requiring an attached agent
     (matches EC-16).
- **Grounded code facts** (checked, not assumed):
  - No new tables/columns are needed for the **agent** path — `eval_run_batches`,
    `eval_runs.batch_id`/`status`/`traces_errored`, `eval_run_batches.agent_version` already
    exist and are migrated (`server/src/db/schema/eval.ts`). The **only** new migration is the
    `eval_run_batches` owner-generalization (decision 2).
  - `expected_output` is already `z.unknown()` on the wire in `EvalCase` + `EvalCaseInput`
    (`vendor/shared/contracts/{knowledge,eval-ci}.ts`), so `ExpectedFinding[]` is a
    **scoring/DTO-layer** change, not a wire-schema break.
  - The server and client vendored copies are **separate files in separate package trees** and
    already diverge in unrelated ways (client lacks `AgentManifest`/`openrouter`). Slice A owns
    the server copy, Slice B owns the client copy — zero file overlap; the coupling is that the
    new schemas must be **byte-identical**, so §7 pins the exact Zod text.
  - `reviewPullRequest` accepts `skills?: string[]` prompt-blocks (`reviewer-core/src/review/run.ts:56,138`);
    agent runs build them via `skills/helpers.skillPromptBlock` (`reviews/run-executor.ts:416`).
  - `activeKeyFor()` already maps `/eval → "eval"` (`components/app-shell/helpers.ts:36`); nav.ts
    has no `eval` entry yet.
  - The agent `evals` tab already exists in `TABS` (`AgentEditor/constants.ts`) and `VALID_TABS`
    (`useAgentEditorPage.ts:11`) — this is a **content** rework, not a new tab registration. The
    skill `evals` tab **is** new (must be added to `SkillsView.tsx:42` `VALID_TABS`).
- **Residual assumptions** (flag for implementers, low risk):
  - The `FeatureModelId` used for a bare-skill run must exist in the enum
    (`vendor/shared/contracts/platform.ts`) — verify an `eval`/review-default id exists or add
    one to **both** vendored copies (Slice A owns server copy; if a new id is needed on the
    client copy, Slice B mirrors it — coordinate via §7).
  - The dashboard aggregation (`GET /eval/dashboard`, `GET /agents/:id/eval-dashboard`) derives
    entirely from persisted `eval_run_batches`/`eval_runs` rows — no LLM (AC-38).

## 3. Execution mode

**multi-agent** — two non-overlapping slices, both `[SPAWN]`:

- **Slice A — Backend**, owns `server/**` (incl. `server/src/vendor/shared/**`, `server/test/**`, `server/src/db/seed.ts`).
- **Slice B — Frontend**, owns `client/**` (incl. `client/src/vendor/**`, `client/messages/**`).

They run in parallel on the same branch; the client never imports the server. The only shared
artifact is the pinned contract text in §7 (both slices write it into their own vendored copy).
`pnpm verify:l06` (AC-24) runs after both slices land. One optional serial step: extend
`verify:l06` in the root `package.json` — assigned to Slice A (§10).

## 4. Scope

**In scope**
- Backend: `PUT` edit endpoint; manual `POST` create; single-case run; `ExpectedFinding[]`
  scoring/DTO rework + legacy normalize shim; skill-scoped list/run/create/edit/delete;
  `eval_run_batches` owner-generalization migration; two dashboard read endpoints; seed rewrite
  to the array shape; `EvalCaseEditInput` contract + `ExpectedFinding` schema in both vendored copies.
- Frontend: `EvalCaseModal`; reworked Agent-Editor Evals tab (per-case Run/Edit/Delete + "New
  eval case" + "Run all evals" + "View full dashboard →"); `SkillEditor` Evals tab; `FindingCard`
  opens the modal instead of creating directly; `/eval` dashboard + `/eval/[agentId]` detail +
  Compare-runs modal; `/eval` sidebar nav entry; eval query hooks for the new endpoints.

**Out of scope** (spec Non-goals — do NOT build): LLM judge / any LLM in scoring; agent
export / peer-test; CI ingestion / conformance / compose-review; auto-running evals; editing a
case's frozen `input_diff`; statistical/variance tooling; **"Promote v7"** and the system-prompt
diff in the Compare-runs modal (firm Non-goal — the modal shows per-metric deltas + cost only).

## 5. Module map consulted

- `server/src/modules/eval/**` — the module being extended (routes/service/repository/helpers/
  scoring/runner/constants all present today). Reference clean module: `modules/agents/`.
- `server/src/platform/container.ts` — DI composition root; already exposes `agentsRepo`,
  `skillsRepo`, `reviewRepo` (the only place allowed to wire sibling repos — server INSIGHTS 2026-06-22).
- `server/src/modules/settings/feature-models.ts` — `resolveFeatureModel` for bare-skill runs.
- `server/src/modules/skills/helpers.ts` — `skillPromptBlock` (pure; cross-module-domain import
  is an accepted `warn` precedent, same as `run-executor`).
- `server/src/db/schema/eval.ts`, `server/src/db/seed.ts` — schema + seed.
- `reviewer-core` — `reviewPullRequest`, `groundFindings` (consumed, not edited).
- `client/src/app/agents/[id]/_components/AgentEditor/**`, `client/src/app/skills/_components/**`,
  `client/src/app/repos/[repoId]/pulls/[number]/_components/FindingCard/**`,
  `client/src/lib/hooks/eval.ts`, `client/src/vendor/ui/nav.ts`, `client/messages/*/shell.json`.

## 6. Insights to respect

**Server** (`server/INSIGHTS.md`)
- Grep for scaffolding before building — most contracts/tables here already exist
  (`server/INSIGHTS.md:17`). Confirmed: eval tables + `EvalDashboard`/`EvalTrendPoint`/
  `EvalRunResult`/`EvalCaseInput` contracts already present.
- Non-agent LLM features resolve provider+model via `resolveFeatureModel(container, workspaceId,
  '<featureId>')` — do NOT hardcode a model (`server/INSIGHTS.md:18`). Use for bare-skill runs.
- A service needing another module's repo goes through a **container** getter, never `new
  XRepository()` or a sibling import; importing a sibling's pure `helpers.ts` is an accepted
  `warn` (`server/INSIGHTS.md:29`). Applies to `skillsRepo` + `skillPromptBlock`.
- Persist `ReviewOutcome.costUsd`; never recompute (`server/INSIGHTS.md:30`). Runner already does.
- Onion layering is machine-enforced — `pnpm lint:arch` must pass 0 errors
  (`server/INSIGHTS.md:34`). No Drizzle in service/routes; all DB in `repository.ts`.
- Route IT tests live in `server/test/*.it.test.ts`; gate on Docker; `startPg()` + `seed(db)`;
  drive via `app.inject` (`server/INSIGHTS.md:19`). To prove **zero LLM calls** inject mock LLM
  **and** `overrides.secrets = { get: async () => undefined }` (`server/INSIGHTS.md:20,24`).
- Enforce **workspace filtering in the query**, not the caller, for any read/list/mutate — join
  through the workspace boundary (`server/INSIGHTS.md:41`). The `PUT` edit + skill routes must
  scope by workspace like the existing agent path.
- `.nullable()` on a shared contract makes the key **required**; use `.nullish()` for optional
  new fields (`server/INSIGHTS.md:49`).

**Client** (`client/INSIGHTS.md`)
- Money renders "—" for null, never "$0.00" — use `formatCost` (`client/INSIGHTS.md:17`).
- A server component must not import the `@devdigest/ui` barrel (recharts) — every page here is
  `"use client"`; the `/eval` pages (which use a trend chart) **must** be `"use client"`
  (`client/INSIGHTS.md:22`).
- Adding a nav item / editor tab needs runtime wiring neither typecheck nor unit tests catch:
  nav key ↔ `shell.json` `nav.<key>` label ↔ `activeKeyFor()` ↔ (for tabs) the `VALID_TABS`
  whitelist (`client/INSIGHTS.md:28`). Checklist for `/eval` nav + the new skill `evals` tab.
- A repo-scoped page at a global route reads the active repo via `useActiveRepo()`; but `/eval`
  is **workspace-global** (agents/skills are workspace-level), so it does **not** need a repoId
  (`client/INSIGHTS.md:33`, spec Decision 5).
- Don't `pnpm build` against a live dev server — corrupts `.next` (`client/INSIGHTS.md:44`); rely
  on `pnpm typecheck` + unit tests.

**Root** (`INSIGHTS.md`)
- Vendored `*/vendor/shared/**` has **no sync script** — server and client copies are edited
  **identically** by hand; forgetting one side compiles locally but fails the other's typecheck
  (`INSIGHTS.md:32`). §7 pins the exact text so both slices match.
- Multi-agent slices run same-branch with **non-overlapping file sets** — the non-overlap
  invariant prevents write collisions (`INSIGHTS.md:27`). For each open decision, check it
  doesn't force an edit to a file no slice owns (`INSIGHTS.md:53`).

## 7. Pinned contract text (both vendored copies write this identically)

Add to **`knowledge.ts`** (server + client copies), keeping `EvalExpectation` exported (the
normalize shim still references its runtime shape; do not delete it):

```ts
// ExpectedFinding — the canonical expected_output entry (SPEC-03 Contracts §1, DECIDED 2026-07-11).
// Only file + start_line are load-bearing for match() (AC-11); severity/category/title are
// authoring/display only. expected_output is an ExpectedFinding[]: [] = "expect ZERO findings",
// [e1,e2,…] = the case passes iff EVERY entry is matched by >=1 produced finding.
export const ExpectedFinding = z.object({
  file: z.string(),
  start_line: z.number().int(),
  end_line: z.number().int().nullish(), // defaults to start_line in match()
  severity: Severity.nullish(),         // reuse the existing Severity enum
  category: FindingCategory.nullish(),  // reuse the existing FindingCategory enum
  title: z.string().nullish(),
});
export type ExpectedFinding = z.infer<typeof ExpectedFinding>;
```
> Implementer note: reuse the existing `Severity`/`FindingCategory` enums already imported/available
> in the contracts (check `findings.ts`); if not in scope in `knowledge.ts`, import them there.
> Keep `end_line` etc. `.nullish()` (NOT `.nullable()`) per server INSIGHTS `.nullable()`-is-required gotcha.

Add to **`eval-ci.ts`** (server + client copies):

```ts
// Curation subset for PUT /…/eval-cases/:caseId (SPEC-03 Contracts §6, AC-25/26). Deliberately
// EXCLUDES the frozen input fields (input_diff/input_files/input_meta) so AC-26 holds at the type
// level — an edit can never re-freeze a different input under the same case id.
export const EvalCaseEditInput = z.object({
  name: z.string().min(1).optional(),
  expected_output: z.unknown().optional(),
  notes: z.string().nullish(),
});
export type EvalCaseEditInput = z.infer<typeof EvalCaseEditInput>;
```

The runtime **normalize shim** (Slice A, in `eval/helpers.ts` — pure, deterministic) coerces any
persisted value to `ExpectedFinding[]`:
- already an array → parse each entry as `ExpectedFinding` (pass through);
- `{ type:'must_find', file, start_line, end_line }` → `[{ file, start_line, end_line }]`;
- `{ type:'must_not_flag', … }` → `[]`;
- anything else / null → `[]`.

## 8. Ordered task checklist

Grouped **production** then **tests**. Labels: `[SHARED]`=vendored contract, `[SERVER]`,
`[MIGRATION]`, `[SEED]`, `[CLIENT]`, `[TEST-UNIT]`, `[TEST-IT]`. Dependencies noted inline.

### Slice A — Backend production

- [ ] **A1 `[SHARED]`** — Add `ExpectedFinding` (knowledge.ts) + `EvalCaseEditInput` (eval-ci.ts)
  to the **server** vendored copy per §7; export from the barrel if needed. Verify/extend
  `FeatureModelId` for a bare-skill review model. *No deps. Foundational for A2–A9.*
  — **AC-25, AC-34, Contracts §1/§6**
- [ ] **A2 `[MIGRATION]`** — Generalize `eval_run_batches`: edit `server/src/db/schema/eval.ts`
  to add `ownerKind`/`ownerId`, make `agentId` **nullable** (kept for agent-version provenance),
  then run **`pnpm db:generate`** (NEVER hand-edit `db/migrations/**`). *Dep: none (schema).* 
  — **Decision 2 (owner-generalized batches); AC-31/AC-32 (skill runs need a batch home)**
- [ ] **A3 `[SERVER]`** — Rework scoring to `ExpectedFinding[]`: rewrite `eval/scoring.ts`
  `match()`/`score()` so an expectation is an array (empty `[]` = expect-zero → every produced
  finding is FP; non-empty → pass iff EVERY entry matched by ≥1 finding); update `ScoredCase`.
  Add the **normalize shim** + rewrite `deriveExpectation` (accepted → single-entry array;
  dismissed → `[]`) in `eval/helpers.ts`. *Dep: A1.*
  — **AC-1, AC-2, AC-11, AC-12, AC-13, AC-14, AC-15, AC-16, AC-16a, EC-3..6, EC-14**
- [ ] **A4 `[SERVER]`** — Owner-generalize the repository (`eval/repository.ts`): replace
  hardcoded `eq(ownerKind,'agent')` filters with an `ownerKind` param on
  list/insert/delete/dedupe; generalize `insertBatch`/history/compare queries to
  `ownerKind`+`ownerId` (nullable `agentId`); add `updateCase(workspaceId, ownerKind, ownerId,
  caseId, patch)` (name/expected_output/notes only) and `getCase`. *Dep: A2.*
  — **AC-5, AC-25, AC-26, AC-31, AC-4a**
- [ ] **A5 `[SERVER]`** — Service edit + manual create + single-case run
  (`eval/service.ts`, `eval/runner.ts`): `editCase` (AC-25/26/27 — retain run history),
  `createCaseManual` (no finding_id → `EvalCaseInput`, validate `input_diff` parses +
  `expected_output` valid → EC-15), `runSingleCase` (AC-29/30 → `EvalRunResult`). Keep per-case
  isolation (AC-17a/EC-7/EC-8). *Dep: A3, A4.*
  — **AC-25, AC-26, AC-27, AC-28, AC-29, AC-30, EC-13, EC-15**
- [ ] **A6 `[SERVER]`** — Skill-owner seam: service methods for skill list/create/edit/delete/run
  parameterized by `ownerKind='skill'`; **workspace guard** via `container.skillsRepo.getById(
  workspaceId, id)` (mirrors the `agentsRepo` guard); build the skill's prompt block via
  `skills/helpers.skillPromptBlock` and pass `skills:[block]` to `reviewPullRequest`; resolve
  provider/model via `resolveFeatureModel(container, workspaceId, …)` (bare skill, EC-16). *Dep: A5.*
  — **AC-31, AC-32, EC-16**
- [ ] **A7 `[SERVER]`** — Dashboard read service: aggregate persisted batches/runs into the
  scaffolded `EvalDashboard` (current/delta/trend[]/recent_runs[]/alert) for an owner, and a
  cross-agent summary for `/eval`; **zero LLM**; empty/first-run state per AC-16/EC-17. *Dep: A4.*
  — **AC-36, AC-37, AC-38, EC-17**
- [ ] **A8 `[SERVER]`** — Routes (`eval/routes.ts`): add `PUT /agents/:id/eval-cases/:caseId`
  (`EvalCaseEditInput`); make `POST /agents/:id/eval-cases` also accept a manual `EvalCaseInput`
  body (no `finding_id`); `POST /agents/:id/eval-cases/:caseId/eval-run`; the **skill-scoped
  mirror** (`GET/POST/PUT/DELETE /skills/:id/eval-cases…`, `POST /skills/:id/eval-runs`,
  `POST /skills/:id/eval-cases/:caseId/eval-run`); `GET /agents/:id/eval-dashboard` +
  `GET /eval/dashboard`. Each declares a Zod schema, calls one service method, `getContext` for
  tenancy; keep the `RUN_RATE_LIMIT` on every run route. *Dep: A5, A6, A7.*
  — **AC-9, AC-19, AC-20, AC-25, AC-28, AC-29, AC-31, AC-36, AC-38**
- [ ] **A9 `[SEED]`** — Update `server/src/db/seed.ts` so the ≥5 promoted demo cases write
  `expected_output` in the **`ExpectedFinding[]`** shape (accepted → single-entry; dismissed →
  `[]`); idempotent re-seed regenerates the demo set. *Dep: A3.*
  — **Dependencies (seed source); Contracts §1 (seed emits array shape)**

### Slice B — Frontend production

- [ ] **B1 `[SHARED]`** — Add `ExpectedFinding` + `EvalCaseEditInput` to the **client** vendored
  copy (`client/src/vendor/shared/contracts/{knowledge,eval-ci}.ts`) **byte-identical to A1**
  per §7. *No deps. Foundational for B2–B7.* — **Contracts §1/§6**
- [ ] **B2 `[CLIENT]`** — Extend `client/src/lib/hooks/eval.ts`: hooks for edit (`PUT`),
  manual create, single-case run, skill-scoped variants (parameterize by owner or add
  `useSkillEvalCases`/…), `useAgentEvalDashboard`, `useEvalDashboard` (cross-agent). Keep them thin
  (`api.*` + invalidation). *Dep: B1.* — **AC-25, AC-28, AC-29, AC-31, AC-36, AC-38**
- [ ] **B3 `[CLIENT]`** — `EvalCaseModal` under
  `client/src/app/agents/[id]/_components/AgentEditor/_components/EvalCaseModal/`: Name field;
  Input tabs (Diff/Files/PR meta — read-only for finding-promoted/saved cases, editable for a new
  manual case); Expected-output editor over `ExpectedFinding[]` with a validity indicator +
  **"Finding skeleton"** helper; last-run status line; **Run on save** toggle; Cancel/Run
  case/Save. Pre-fill from a finding OR an existing case OR empty (new). **Design:
  `09-target-evalcasemodal.png`.** *Dep: B1, B2.* — **AC-30, AC-34, AC-35**
- [ ] **B4 `[CLIENT]`** — Rework `EvalsTab.tsx` (`AgentEditor/_components/EvalsTab/`): per-case
  **Run/Edit/Delete** icon buttons + pass/fail indicator + last-run summary; header **"New eval
  case"** + **"Run all evals"**; **remove** inline run-history + compare (moves to `/eval/[agentId]`)
  and add a **"View full dashboard →"** link; open `EvalCaseModal` for New/Edit; adapt the case
  row's expectation display to `ExpectedFinding[]`. **Design: `08-target-agenteditor-evalstab.png`.**
  *Dep: B3.* — **AC-2, AC-5, AC-22**
- [ ] **B5 `[CLIENT]`** — `FindingCard.tsx` change: the "Turn into eval case" action **opens
  `EvalCaseModal` pre-filled** instead of calling `onCreateEvalCase()` directly; thread the modal
  open through the finding's owning agent context. **Design (current):
  `04-current-state-findingcard-turn-into-eval-case.png`.** *Dep: B3.* — **AC-21**
- [ ] **B6 `[CLIENT]`** — `SkillEditor` **Evals** tab (`skills/_components/SkillEditor/`): add
  `evals` to the tabs array + render switch + to `VALID_TABS` in `SkillsView.tsx:42`; mirror the
  Agent Evals tab (case list, per-case Run/Edit/Delete, "New eval case", metric tiles) backed by
  the skill-scoped hooks (B2). **Design: `03-review-feedback-evalstab-skilleditor.png`.**
  *Dep: B2, B4 (reuse tab pieces).* — **AC-31, AC-33**
- [ ] **B7 `[CLIENT]`** — `/eval` routes under `client/src/app/eval/` (both **`"use client"`**):
  `page.tsx` (Eval Dashboard: agents list w/ recall/precision/citation_accuracy + sparkline +
  "Recent eval runs · all agents" table linking to detail — **`05-target-eval-dashboard.png`**);
  `[agentId]/page.tsx` (metric cards w/ deltas, metric-trend line chart, runs table with
  row-select checkboxes — **`06-target-agent-eval-detail-page.png`**) + a **Compare-runs modal**
  (per-metric deltas + cost only; **NO** prompt diff / Promote —
  **`07-target-compare-runs-modal.png`**). Keep `page.tsx` thin; logic in `_components`/`_lib`.
  *Dep: B2.* — **AC-20, AC-23, AC-36, AC-37**
- [ ] **B8 `[CLIENT]`** — `/eval` sidebar nav: add an `eval` entry to `client/src/vendor/ui/nav.ts`
  (plain `/eval` href, workspace-level) + a `nav.eval` label to **every** locale's
  `client/messages/*/shell.json` (`activeKeyFor` already maps `/eval`). *Dep: none (independent).*
  — **US-15 (dashboard discoverable); client INSIGHTS nav-wiring checklist**

### Slice A — Backend tests

- [ ] **A-T1 `[TEST-UNIT]`** — Rewrite/extend `eval/scoring.test.ts` for `ExpectedFinding[]`:
  match/overlap, multi-entry pass-iff-all, empty-`[]` FP, empty-denominator=1.0, inert extra
  findings, **normalize shim** cases (legacy union → array). Assert **no LLM constructed** in the
  scoring path. — **AC-10..16a, EC-14**
- [ ] **A-T2 `[TEST-IT]`** — `server/test/eval-*.it.test.ts`: create-from-finding (accepted/
  dismissed/neither/dedupe/workspace), **edit** (retains history, ignores frozen-input fields),
  **manual create**, **single-case run**, full-set run (persist batch + per-case rows, errored
  isolation, cost), history, compare, **skill-scoped** list/run, **dashboard** reads (zero LLM via
  mock-LLM + `secrets:{get:async()=>undefined}`). — **AC-1..8, AC-17..20, AC-25..32, AC-38, EC-7/8/13/15/16**

### Slice B — Frontend tests

- [ ] **B-T1 `[TEST-UNIT]`** — `EvalCaseModal.test.tsx` (RTL): renders Name/Input tabs/Expected
  editor/Run-on-save/actions; pre-fill from finding vs empty; Run-on-save persists then runs. — **AC-30, AC-34, AC-35**
- [ ] **B-T2 `[TEST-UNIT]`** — `EvalsTab.test.tsx` (update): per-case Run/Edit/Delete, "New eval
  case" opens modal, "View full dashboard →" present, no inline history/compare. — **AC-22**
- [ ] **B-T3 `[TEST-UNIT]`** — `FindingCard.test.tsx` (update): action opens the modal (not a
  direct create). — **AC-21**
- [ ] **B-T4 `[TEST-UNIT]`** — `/eval` detail + Compare-runs modal: deltas direction (up/down/flat),
  two-row select → Compare, no Promote/prompt-diff rendered. — **AC-23, AC-37**

### Serial (Slice A owns)

- [ ] **A10 `[SERVER]`** — Extend `verify:l06` in root `package.json` to include the new server
  IT files + client `EvalCaseModal`/`/eval` component tests. *Dep: all above.* — **AC-24**

> **Every spec AC is covered** by ≥1 task above. Traceability spot-check for the reviewer:
> AC-21→B5, AC-22→B4, AC-25..27→A5/A8, AC-31..33→A6/A8/B6, AC-36..38→A7/A8/B7, AC-24→A10.

## 9. Skills per task

Routed by path per the `pr-self-review` table.

- **A1 `[SHARED]`** (contracts/*.ts, Zod): [zod](../skills/zod/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md), [security](../skills/security/SKILL.md)
- **A2 `[MIGRATION]`** (db/schema): [drizzle-orm-patterns](../skills/drizzle-orm-patterns/SKILL.md), [postgresql-table-design](../skills/postgresql-table-design/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md)
- **A3 `[SERVER]`** (scoring/helpers — domain): [onion-architecture](../skills/onion-architecture/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md), [zod](../skills/zod/SKILL.md)
- **A4 `[SERVER]`** (repository): [drizzle-orm-patterns](../skills/drizzle-orm-patterns/SKILL.md), [postgresql-table-design](../skills/postgresql-table-design/SKILL.md), [onion-architecture](../skills/onion-architecture/SKILL.md), [security](../skills/security/SKILL.md)
- **A5, A6, A7 `[SERVER]`** (service/runner): [onion-architecture](../skills/onion-architecture/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md), [security](../skills/security/SKILL.md), [zod](../skills/zod/SKILL.md)
- **A8 `[SERVER]`** (routes): [fastify-best-practices](../skills/fastify-best-practices/SKILL.md), [onion-architecture](../skills/onion-architecture/SKILL.md), [zod](../skills/zod/SKILL.md), [security](../skills/security/SKILL.md)
- **A9 `[SEED]`** (db/seed + eval/helpers): [drizzle-orm-patterns](../skills/drizzle-orm-patterns/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md)
- **A-T1 `[TEST-UNIT]`**: [typescript-expert](../skills/typescript-expert/SKILL.md), [zod](../skills/zod/SKILL.md)
- **A-T2 `[TEST-IT]`**: [fastify-best-practices](../skills/fastify-best-practices/SKILL.md), [drizzle-orm-patterns](../skills/drizzle-orm-patterns/SKILL.md), [security](../skills/security/SKILL.md)
- **B1 `[SHARED]`** (contracts/*.ts, Zod): [zod](../skills/zod/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md)
- **B2 `[CLIENT]`** (hooks): [frontend-architecture](../skills/frontend-architecture/SKILL.md), [react-best-practices](../skills/react-best-practices/SKILL.md), [next-best-practices](../skills/next-best-practices/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md), [security](../skills/security/SKILL.md)
- **B3, B4, B5, B6, B7 `[CLIENT]`** (components/pages): [frontend-architecture](../skills/frontend-architecture/SKILL.md), [next-best-practices](../skills/next-best-practices/SKILL.md), [react-best-practices](../skills/react-best-practices/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md), [security](../skills/security/SKILL.md)
- **B8 `[CLIENT]`** (nav.ts + messages): [frontend-architecture](../skills/frontend-architecture/SKILL.md), [next-best-practices](../skills/next-best-practices/SKILL.md)
- **B-T1..B-T4 `[TEST-UNIT]`**: [react-testing-library](../skills/react-testing-library/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md)

## 10. File ownership (multi-agent — non-overlapping)

**Slice A — Backend `[SPAWN]`** owns exclusively:
- `server/src/vendor/shared/contracts/{knowledge,eval-ci}.ts` (+ `platform.ts` if a `FeatureModelId` is added), barrel `index.ts`
- `server/src/db/schema/eval.ts` + generated `server/src/db/migrations/**` (via `pnpm db:generate` only)
- `server/src/modules/eval/{routes,service,repository,helpers,scoring,runner,constants}.ts` + `scoring.test.ts`
- `server/src/platform/container.ts` (only if a getter must be added — `skillsRepo` already exists)
- `server/src/db/seed.ts`
- `server/test/eval-*.it.test.ts`
- `package.json` (root) — `verify:l06` line (A10; the only root-file edit, Slice A only)

Reuse patterns to read (cite one file, don't re-explore): scoring rewrite ← `eval/scoring.ts:33,91`;
container getter pattern ← server INSIGHTS 2026-06-22 (`modules/conventions/service.ts`);
skill prompt block ← `reviews/run-executor.ts:416` + `skills/helpers.skillPromptBlock`; feature-model
resolution ← `modules/settings/feature-models.ts`; IT harness ← `server/test/pulls-findings-summary.it.test.ts`;
cost persistence ← `eval/runner.ts:74`.

**Slice B — Frontend `[SPAWN]`** owns exclusively:
- `client/src/vendor/shared/contracts/{knowledge,eval-ci}.ts` (+ `platform.ts` if mirrored)
- `client/src/lib/hooks/eval.ts`
- `client/src/app/agents/[id]/_components/AgentEditor/_components/EvalCaseModal/**` (new)
- `client/src/app/agents/[id]/_components/AgentEditor/_components/EvalsTab/**`
- `client/src/app/skills/_components/SkillEditor/**` + `client/src/app/skills/_components/SkillsView/SkillsView.tsx`
- `client/src/app/repos/[repoId]/pulls/[number]/_components/FindingCard/**`
- `client/src/app/eval/**` (new: `page.tsx`, `[agentId]/page.tsx`, `_components`, `_lib`)
- `client/src/vendor/ui/nav.ts`, `client/messages/*/shell.json`

Reuse patterns to read: metric tiles ← `EvalsTab/_components/MetricTile`; compare view ←
`EvalsTab/_components/CompareView`; run grouping ← `EvalsTab/helpers.ts` (`groupRunsByBatch`);
`formatCost` ← `client/src/lib/format-cost.ts`; workspace-global route ← `client/INSIGHTS.md:33`;
trend/line chart ← `@devdigest/ui` `LineChart` (client component only); tab wiring checklist ←
`client/INSIGHTS.md:28`.

**Coordination invariant**: A1 and B1 write the **same** `ExpectedFinding`/`EvalCaseEditInput`
Zod text (§7). No file is owned by both slices (server vs client trees are disjoint). If a new
`FeatureModelId` is required, it lands in **both** `platform.ts` copies identically (A owns
server, B owns client) — flag in the slice notes so neither forgets its side (root INSIGHTS:32).

```mermaid
flowchart LR
  subgraph A [Slice A — server/**]
    A1[A1 contracts] --> A3[A3 scoring+shim]
    A2[A2 migration] --> A4[A4 repo owner-generalize]
    A1 --> A4
    A3 --> A5[A5 edit/manual/single-run]
    A4 --> A5
    A5 --> A6[A6 skill seam]
    A4 --> A7[A7 dashboard reads]
    A5 --> A8[A8 routes]
    A6 --> A8
    A7 --> A8
    A3 --> A9[A9 seed]
  end
  subgraph B [Slice B — client/**]
    B1[B1 contracts] --> B2[B2 hooks]
    B2 --> B3[B3 EvalCaseModal]
    B3 --> B4[B4 EvalsTab]
    B3 --> B5[B5 FindingCard]
    B4 --> B6[B6 SkillEditor Evals]
    B2 --> B7[B7 /eval pages]
    B8[B8 nav]
  end
  A1 -. identical Zod text §7 .-> B1
  A8 -. endpoints consumed by .-> B2
```

## 11. Acceptance criteria (runnable)

- `cd server && pnpm typecheck` — green.
- `cd server && pnpm lint:arch` — **0 errors** (onion layering; skill `helpers` import is an
  accepted `warn` only).
- `cd server && pnpm exec vitest run --exclude '**/*.it.test.ts' src/modules/eval` — scoring +
  shim unit tests green (AC-10..16a).
- `cd server && pnpm exec vitest run test/eval` — IT green (AC-1..8, AC-17..20, AC-25..32, AC-38;
  each run/dashboard IT asserts **zero LLM calls** via mock LLM + `secrets:{get:async()=>undefined}`).
- Migration applies: `cd server && pnpm db:generate` produced a migration; `pnpm db:migrate`
  applies clean; `pnpm db:seed` regenerates demo cases in the `ExpectedFinding[]` shape.
- `cd client && pnpm typecheck` — green.
- `cd client && pnpm exec vitest run EvalCaseModal EvalsTab FindingCard` + the `/eval` component
  tests — green (AC-21, AC-22, AC-23, AC-30, AC-34, AC-35, AC-37).
- **`pnpm verify:l06`** (root) — green end-to-end (AC-24), after A10 extends it.
- Verify lanes come straight from each spec `AC-N`'s `verify:` (unit/it) — do not re-decide.

## 12. Risks / do-not-touch

- **`server/src/db/migrations/**` — regenerate-only** via `pnpm db:generate`; never hand-edit
  (A2). Editing the schema `.ts` then generating is the only correct path.
- **`*/vendor/shared/**` — edited at each copy by hand, identically** (no sync script). A1/B1 must
  match §7 byte-for-byte, incl. any `FeatureModelId` addition in both `platform.ts` copies.
- **`client/src/vendor/ui/**` is normally do-not-touch**, but the feature-owner explicitly
  approved editing `nav.ts` for the `/eval` entry (B8) — scope the edit to the one nav entry.
- **Skill-owned run batches** rely on A2's owner-generalized `eval_run_batches` — A6/A8 must not
  write a skill batch with a non-null `agent_id`. A `[TEST-IT]` skill-run case guards this.
- **Legacy `expected_output` rows** are normalized at read time (A3 shim) — do NOT write a
  destructive data migration (EC-14).
- **Compare-runs modal**: per-metric deltas + cost ONLY — no prompt diff, no "Promote v7" (firm
  Non-goal). Don't let `07-target-compare-runs-modal.png` (which shows both) mislead the build.
- **Cross-module rule**: eval service must reach `skills` only via `container.skillsRepo` +
  the pure `skills/helpers.skillPromptBlock` (accepted `warn`); never import `modules/skills`
  routes/service, never `modules/reviews`.

## 13. Implementer contract

- **Read before edit**; one task at a time in dependency order (§8).
- **Invoke the linked skills (§9) before editing** each task's files.
- **Stay inside your slice's files (§10).** Slice A never touches `client/**`; Slice B never
  touches `server/**`. The one shared concept (the pinned Zod text §7 + any `FeatureModelId`) is
  duplicated into each slice's own vendored copy — identical text, separate files.
- **Open the cited design PNG** for every `[CLIENT]` UI task before building it.
- After each task: `pnpm typecheck` + the task's unit tests. Backend also `pnpm lint:arch`.
  `pr-self-review` remains the commit gate (not the implementer's job to pass fully).
- Do not commit; leave changes for review.
