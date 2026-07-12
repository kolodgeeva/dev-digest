# Implementation Plan — Eval Pipeline

**Spec: SPEC-03 — `specs/2026-07-07-eval-pipeline.md`** (status: approved) · **Execution mode: single-agent (one ordered sequence)**

## 1. Goal

Turn real accept/dismiss decisions on `FindingCard`s into a **regression suite** for a
review agent. A user promotes a finding to an immutable **eval case** (frozen diff fragment +
a `must_find`/`must_not_flag` expectation derived from `accepted_at`/`dismissed_at`), then
runs the agent (current prompt/model/skills) against the whole set via
`POST /agents/:id/eval-runs`. Each case is re-reviewed through `reviewPullRequest`
(reviewer-core) on its frozen input; **scoring is pure code with zero LLM calls** —
`recall`/`precision`/`citation_accuracy` + cost — persisted as one `eval_run_batches` row plus
per-case `eval_runs` rows, browsable and comparable side-by-side (labelled by agent version) in
a new **Evals** tab of the Agent Editor. The DB tables (`eval_cases`, `eval_runs`) and most Zod
contracts already exist; this feature fills the module/route/scoring/seed/UI gap and adds one
migration (`eval_run_batches` + `eval_runs.batch_id`).

## 2. Requirement check

- Spec is approved; all six earlier open questions are resolved in its **Decisions log** —
  planned against them as given (run grouping = `eval_run_batches`; version provenance;
  precision/empty-denominator = 1.0 with unmatched findings inert; `traces_errored`;
  skill-owned sets deferred; duplicate-case dedupe; seed promotes existing findings).
- **Traceability:** every `AC-1…AC-24` (incl. `AC-4a`, `AC-16a`, `AC-17a`) and `EC-1…EC-12`
  maps to at least one task below — see the `satisfies:` tags. No AC is left uncovered.
- **Two implementation-level ambiguities found beyond the spec — resolved by the feature owner,
  confirmed below (locked in, no longer open):**
  - **Decision — `agent_version` storage.** Contracts §5 declares `agent_version_id: uuid FK
    agent_versions`, but `agent_versions` (`server/src/db/schema/agents.ts:38-49`) has a
    **composite PK `(agent_id, version)`** and **no uuid `id` column** — nothing to FK a uuid
    to. **Confirmed:** store the integer `version` (`agents.version` at run time) on the batch
    as an `agent_version` (integer) column on `eval_run_batches` — no migration to
    `agent_versions` needed. A run is labelled/compared by `agent_id + agent_version`; the
    contract surfaces it as `agent_version_id: string` (the version rendered as text) for
    compare-view display, per the Contracts §5 field name.
  - **Decision — case owner when creating from a finding.** The route is
    `POST /agents/:id/eval-cases` (path carries the owner agent); AC-1 and Contracts §2 phrase
    the case as owned by "the finding's agent," but the finding's `review.agent_id` can be
    `null` (e.g. the seed's sample review, `server/src/db/seed.ts:138-150`), so ownership can't
    always be derived purely from the finding. **Confirmed:** `owner_id = path :id` agent is
    authoritative; the finding only supplies `file:line` + frozen diff + expectation, and is
    still workspace-validated via finding→review→PR→workspace (no `review.agent_id` mismatch
    check).
- Recommendations surfaced (accept/reject): **R1** keep the eval module fully self-contained —
  it re-queries finding→review→PR context itself rather than importing the `reviews` sibling
  (onion: no cross-module coupling). **R2** freeze `input_diff` as the finding's file patch
  (from `pr_files`) so a run parses it with the same `parseUnifiedDiff` the review path uses.

## 3. Execution mode

**single-agent** — one implementer executes the ordered sequence in §8 start to finish
(migration → contracts → scoring → repo/service/routes → register → IT → seed → UI → verify
script). No parallel slices. Natural dependency chain is backend → shared → client → tests.

## 4. Scope

**In scope:** `eval_run_batches` migration; new `server/src/modules/eval/` (routes → service →
repository + pure `scoring.ts`); the 5 endpoints; rate limit on run; seed promotion of 5
findings; contract extensions in both vendored copies; FindingCard "→ eval case" action; Evals
tab (list, Run, latest metrics, history, two-run compare with up/down/flat deltas); `verify:l06`.

**Out of scope (spec Non-goals):** any LLM in scoring; agent export / peer-test; CI ingestion /
conformance / compose-review; auto-running evals; editing a frozen case; skill-owned eval-set
UI; statistical/variance tooling from the `evals/` harness.

## 5. Module map consulted

- **`server/src/modules/agents/`** — route/service/repository template (cleanest onion module);
  `:id` param + `getContext` workspace resolution (`routes.ts:85-90`); `agents.version` is the
  version snapshot source (`repository.ts:120-146`).
- **`server/src/modules/reviews/`** — `findingContext` join finding→review→PR→workspace
  (`repository/review.repo.ts:124-138`) to MIRROR (not import); `run-executor.ts:167-249` shows
  how a `ReviewInput` is assembled and `container.llm(provider)` resolved; `diff-loader.ts`
  reconstructs a `UnifiedDiff` from `pr_files` patches; rate-limit config pattern
  (`routes.ts:36`).
- **`reviewer-core/`** — `reviewPullRequest` (`src/review/run.ts:129`, returns
  `ReviewOutcome.costUsd`); `groundFindings` (`src/grounding.ts:52`); `sliceDiff`
  (exported `src/index.ts:35`).
- **`server/src/adapters/git/diff-parser.ts:14`** — `parseUnifiedDiff(raw)` (an adapter; safe
  to use from repository/helpers).
- **`server/src/db/schema/eval.ts`** — existing `evalCases`/`evalRuns` columns to EXTEND.
- **`server/src/modules/index.ts`** — static module registry (add `eval`).
- **`client/src/app/agents/[id]/_components/AgentEditor/`** — TABS + render switch;
  `_lib/useAgentEditorPage.ts:11` `VALID_TABS`; **`client/src/app/repos/[repoId]/pulls/
  [number]/_components/FindingCard/FindingCard.tsx`** — `accepted`/`dismissed` already derived
  (`:59-61`), action buttons (`:100-119`); `client/src/lib/api.ts` typed fetch client.

## 6. Insights to respect

- **Persist `ReviewOutcome.costUsd`, never recompute** — cost is already computed in
  reviewer-core (`server/INSIGHTS.md:30`, ref `reviewer-core/src/review/run.ts:116,191`). Sum
  per-case `costUsd` into the batch; if any case is `null`, the sum is `null` → renders "—"
  (EC-12; mirrors the `sum()`→`number|null` note at `server/INSIGHTS.md:32`).
- **Enforce workspace-scoping IN THE QUERY, not in the caller** (`server/INSIGHTS.md:41`) —
  case create/list/run/history/compare must join through the workspace boundary
  (finding→review→PR for create; `agents.workspace_id` for the rest). Never fetch by id alone.
- **Rate-limit the run route like the review trigger** — same LLM fan-out cost
  (`server/INSIGHTS.md:35`; pattern `reviews/routes.ts:36` → `config: { rateLimit: { max: 10,
  timeWindow: '1 minute' } }`). AC-9. `@fastify/rate-limit` is already registered globally
  (`server/src/app.ts:96`), so per-route `config.rateLimit` just works.
- **Adding a shared Zod field as `nullable()` makes the key REQUIRED** — every fixture missing
  it throws (`server/INSIGHTS.md:49`). Use `.nullish()` for optional; grep + update
  `server/test/contracts.test.ts` and client fixtures when touching `EvalRun`/`EvalRunRecord`.
- **A new editor tab needs runtime-only wiring unit tests DON'T catch** (`client/INSIGHTS.md:28`):
  add the key to `TABS` + the render switch in `AgentEditor.tsx` **AND** to `VALID_TABS`
  (`useAgentEditorPage.ts:11`) **AND** an i18n `nav`/tab label — else the tab silently falls
  back to Config.
- **Client pages are `"use client"` TanStack-Query orchestrators** — the Evals tab uses hooks
  on `lib/api.ts`, not RSC data fetching (`client/INSIGHTS.md:22,51`).
- **`dependency-cruiser` treats `import * as t from db/schema` as runtime** — keep the arch lint
  green; the eval repository is the only layer that may import `db/schema` (`server/INSIGHTS.md:45`).

## 7. Files to modify / create

**server (`@devdigest/api`)**
- MODIFY `server/src/db/schema/eval.ts` — add `evalRunBatches` table; add `batchId` FK +
  `status` (`text`, enum `pass|fail|errored`) to `evalRuns`; add `agentVersion` (integer) to the
  batch. Then `cd server && pnpm db:generate` (writes a new file under `db/migrations/**` —
  **generated, never hand-edited**).
- CREATE `server/src/modules/eval/scoring.ts` — pure `score()` + `match()` + `rangesOverlap()`
  (leaf domain; **zero LLM/adapter imports**).
- CREATE `server/src/modules/eval/helpers.ts` — DTO mappers, expectation derivation, frozen-case
  → `ReviewInput` assembly (`parseUnifiedDiff` + `sliceDiff`).
- CREATE `server/src/modules/eval/repository.ts` — Drizzle over `eval_cases`/`eval_runs`/
  `eval_run_batches`; own finding→review→PR→workspace resolver (mirrors `findingContext`).
- CREATE `server/src/modules/eval/service.ts` — use cases; calls `container.llm`,
  `reviewPullRequest`, `groundFindings`, `scoring`, repo. **MUST NOT import `modules/reviews`.**
- CREATE `server/src/modules/eval/routes.ts` — the 5 endpoints; rate limit on the run route.
- CREATE `server/src/modules/eval/constants.ts` — `EMPTY_METRIC = 1.0`, rate-limit config, etc.
- MODIFY `server/src/modules/index.ts` — register `eval`.
- MODIFY `server/src/db/seed.ts` — promote ≥5 accepted/dismissed findings for a demo agent into
  `eval_cases` (seed the findings + set `accepted_at`/`dismissed_at` first if fewer than 5).

**shared contracts (`*/vendor/shared/contracts/**` — vendored: apply the SAME edit to BOTH
`server/src/vendor/shared/contracts/` AND `client/src/vendor/shared/contracts/`)**
- MODIFY `knowledge.ts` — add `EvalExpectation` (discriminated `must_find`/`must_not_flag` +
  `file/start_line/end_line`); the batch aggregate shape (extend/adjacent to `EvalRun`) with
  `traces_errored: number` + `agent_version_id: string`.
- MODIFY `eval-ci.ts` — `EvalCaseFromFindingInput { finding_id }`; extend `EvalRunRecord` with
  per-trace `status: 'pass'|'fail'|'errored'` (replacing the top-level `pass` boolean); the
  compare response `{ a, b, delta: {recall,precision,citation_accuracy} }`.

**client (`@devdigest/web`)**
- MODIFY `client/src/lib/api.ts` — eval API methods (create case, list cases, run, history,
  compare).
- MODIFY `client/src/app/repos/[repoId]/pulls/[number]/_components/FindingCard/FindingCard.tsx`
  — "→ eval case" action, shown only when accepted/dismissed. **Design reference:** matches the
  existing accept/dismiss action row (`FindingCard.tsx:100-119`) — a third pill button in the
  same `s.actions` row, disabled/hidden until `accepted || dismissed`; on click POST and show a
  success tick. `layout: reuse existing action-button styling` (no new layout).
- CREATE `client/src/app/agents/[id]/_components/AgentEditor/_components/EvalsTab/EvalsTab.tsx`
  (+ `index.ts`, colocated sub-components/hooks). **Design reference:** mirror the existing tab
  bodies (`SkillsTab`/`ContextTab`) — a single column: (1) case list (name · expectation badge ·
  origin `file:line`), (2) a **Run** button + latest-run metric tiles
  (recall/precision/citation + pass/total + cost), (3) run history list, (4) a two-run compare
  picker rendering aligned metrics with up/down/flat arrows per metric. `layout: TBD — confirm
  whether compare is a separate sub-panel or inline under history; default to inline sub-panel`.
- MODIFY `AgentEditor.tsx` (TABS + render switch), `AgentEditor/constants.ts` (TABS entry),
  `_lib/useAgentEditorPage.ts:11` (`VALID_TABS` += `"evals"`), and the i18n tab label in every
  locale's messages file (per `client/INSIGHTS.md:28`).

**root**
- MODIFY `package.json` (repo root) — add `verify:l06` (mirrors the `verify:l03` shape at
  `package.json` scripts).

## 8. Ordered task checklist

Dependency flow (single sequence):

```mermaid
flowchart LR
  T1[migration] --> T2[contracts] --> T3[scoring] --> T4[scoring test]
  T2 --> T5[repository] --> T6[helpers] --> T7[service] --> T8[routes] --> T9[register]
  T9 --> T10[IT tests] --> T11[seed]
  T2 --> T12[api client] --> T13[FindingCard] --> T14[FindingCard test]
  T12 --> T15[EvalsTab + wiring] --> T16[EvalsTab test]
  T10 --> T17[verify:l06] ; T16 --> T17
```

### Production tasks (verifiable before tests are authored)

1. `[ ]` **[SERVER] Migration — `eval_run_batches` + `eval_runs` extensions.** Edit
   `db/schema/eval.ts`: add `evalRunBatches { id uuid pk, agentId uuid FK agents, agentVersion
   integer, ranAt timestamptz default now, recall/precision/citationAccuracy doublePrecision,
   tracesPassed/tracesTotal/tracesErrored integer, costUsd doublePrecision (nullable) }`; add
   `batchId uuid FK eval_run_batches` + `status text enum(pass|fail|errored)` to `evalRuns`.
   Run `pnpm db:generate`. **Do NOT hand-edit the generated SQL.** _Depends: none._
   _satisfies: AC-17, AC-17a, AC-18 (persistence substrate)._
2. `[ ]` **[SHARED] Contract extensions (BOTH vendored copies).** In `knowledge.ts`:
   `EvalExpectation`, and the batch aggregate (`EvalRun` + `traces_errored` + `agent_version_id`
   — use `.nullish()` where optional to avoid breaking fixtures, `server/INSIGHTS.md:49`). In
   `eval-ci.ts`: `EvalCaseFromFindingInput`, `EvalRunRecord.status`, the compare response shape.
   Keep server & client copies byte-identical. _Depends: 1._ _satisfies: AC-1, AC-2, AC-5,
   AC-17, AC-17a, AC-20, Contracts §1-§5._
3. `[ ]` **[SERVER] Pure scoring module (`scoring.ts`).** `rangesOverlap`, `match(finding,
   expectation)` = file equality AND line-range overlap; `score(produced, expectations,
   grounding)` → `{ recall, precision, citation_accuracy, per_trace[] }`. Recall over `must_find`
   (≥1 match satisfies a case); precision = TP/(TP+FP), FP = findings hitting a `must_not_flag`
   region only (unmatched findings inert); citation = kept/(kept+dropped); empty denominator →
   `1.0`. **No imports of any LLM/adapter/db code** (leaf module). _Depends: 2._ _satisfies:
   AC-10, AC-11, AC-12, AC-13, AC-14, AC-15, AC-16, AC-16a, EC-3, EC-4, EC-5, EC-6._
4. `[ ]` **[SERVER] Repository (`repository.ts`).** Drizzle over the 3 tables, workspace-scoped:
   `findingForCase(findingId)` (own join finding→review→PR, returns workspace_id + file/line +
   pr_id — mirrors `findingContext`, does **not** import reviews); `caseExistsForFinding`
   (dedupe via `input_meta.finding_id`); `insertCase`, `listCases(agentId)`, `prFilesFor(prId)`
   (own `pr_files` query for the frozen fragment), `insertBatch` + `insertRunRows`,
   `listBatches(agentId)` chronological, `getBatch(id)` + its per-case rows for compare.
   _Depends: 2._ _satisfies: AC-4, AC-4a, AC-5, AC-17, AC-19, AC-20, EC-9, EC-10._
5. `[ ]` **[SERVER] Domain helpers (`helpers.ts`).** Derive expectation from
   `accepted_at`/`dismissed_at` (reject if neither → maps to 400, AC-3); freeze the finding's
   file patch as `input_diff`; assemble `ReviewInput` from a frozen case
   (`parseUnifiedDiff(input_diff)` → `diff`; `sliceDiff` if narrowing); row→DTO mappers
   (`EvalCase`, `EvalRun`, `EvalRunRecord`, compare). _Depends: 4._ _satisfies: AC-1, AC-2,
   AC-3, AC-7, EC-1, EC-7 (parse guard)._
6. `[ ]` **[SERVER] Service (`service.ts`).** `createCaseFromFinding` (workspace-validate via
   `findingForCase`, dedupe AC-4a, derive expectation, freeze diff, insert); `listCases`; `run`
   (load cases; empty set → batch with `traces_total=0`, empty-convention metrics, **zero LLM
   calls**, AC-8/EC-2; else resolve `container.llm(agent.provider)` once, per case:
   `parseUnifiedDiff`→`reviewPullRequest`→`groundFindings`→`score`, **isolate per-case
   parse/model failure as an `errored` trace** excluded from denominators, AC-17a/EC-7/EC-8; sum
   `costUsd` null-propagating, EC-12; persist batch + rows with `agents.version` snapshot);
   `history`; `compare(a,b)` aligned + per-metric delta labelled by version. **No `modules/
   reviews` import.** _Depends: 5._ _satisfies: AC-6, AC-7, AC-8, AC-17, AC-17a, AC-18, AC-19,
   AC-20, EC-2, EC-7, EC-8, EC-11, EC-12._
7. `[ ]` **[SERVER] Routes (`routes.ts`) + register.** `GET/POST /agents/:id/eval-cases`,
   `POST /agents/:id/eval-runs` (**rate limit `{ max: 10, timeWindow: '1 minute' }`**, AC-9),
   `GET /agents/:id/eval-runs`, `GET /agents/:id/eval-runs/compare?a=&b=`. Zod schemas via
   `fastify-type-provider-zod`; `getContext` for workspace; one service call each; 404 when the
   agent isn't in the workspace. Add `eval` to `modules/index.ts`. _Depends: 6._ _satisfies:
   AC-5, AC-6, AC-9, AC-19, AC-20._
8. `[ ]` **[SERVER] Seed promotion.** Extend `seed.ts`: ensure the demo agent has ≥5
   accepted/dismissed findings (seed extra findings + set timestamps if short), then insert ≥5
   `eval_cases` (`owner_kind='agent'`, `owner_id`=demo agent, expectation in `expected_output`,
   frozen `input_diff` that parses, `input_meta.finding_id`). Idempotent. _Depends: 7._
   _satisfies: seed decision (Dependencies), Goals "≥5 demo cases"._
9. `[ ]` **[CLIENT] API client methods (`api.ts`).** `createEvalCase(agentId, findingId)`,
   `listEvalCases(agentId)`, `runEval(agentId)`, `evalHistory(agentId)`, `compareEval(agentId,
   a, b)`. _Depends: 2._ _satisfies: wiring for AC-21, AC-22, AC-23._
10. `[ ]` **[CLIENT] FindingCard "→ eval case" action.** Third action in `s.actions`, rendered
    only when `accepted || dismissed`; on click POST + reflect success. _Depends: 9._
    _satisfies: AC-21, EC-1._
11. `[ ]` **[CLIENT] Evals tab + wiring.** `EvalsTab` (case list, Run, latest metrics, history,
    two-run compare with up/down/flat arrows). Wire `TABS` + render switch (`AgentEditor.tsx`),
    `AgentEditor/constants.ts`, `VALID_TABS` (`useAgentEditorPage.ts:11`), i18n tab label in every
    locale (`client/INSIGHTS.md:28`). _Depends: 9._ _satisfies: AC-22, AC-23, US-5, US-6._
12. `[ ]` **[ROOT] `verify:l06` script.** Add to root `package.json` (mirror `verify:l03`):
    server typecheck + eval unit + eval `.it.test` + client typecheck + FindingCard/EvalsTab unit.
    _Depends: all above + tests._ _satisfies: AC-24._

### Test tasks

13. `[ ]` **[TEST-UNIT] `eval/scoring.test.ts`** — AC-10..16a, EC-3..6; and an assertion that
    the scoring module's import graph contains **no** LLM/adapter/provider import (AC-10 / NFR
    "zero LLM in scoring"). _Depends: 3._
14. `[ ]` **[TEST-IT] `eval/*.it.test.ts`** (DB-backed, `MockLLMProvider` per `server/INSIGHTS.md
    :18`, `adapters/mocks.ts`) — AC-1..8, AC-17, AC-17a (errored trace excluded), AC-18 (summed
    cost), AC-19, AC-20; workspace isolation (AC-4), dedupe (AC-4a/EC-10), empty set (AC-8/EC-2),
    malformed diff + LLM failure isolation (EC-7/EC-8). _Depends: 7 (routes) + 8 (seed optional)._
15. `[ ]` **[TEST-UNIT] `FindingCard.test.tsx`** — action hidden until accepted/dismissed, POST
    on click, success reflected (AC-21). _Depends: 10._
16. `[ ]` **[TEST-UNIT] `EvalsTab.test.tsx`** — renders cases/metrics/history; compare shows
    up/down/flat per metric (AC-22, AC-23). _Depends: 11._

## 9. Skills per task

| Task | Skills (invoke before editing) |
|---|---|
| 1 Migration | [drizzle-orm-patterns](../skills/drizzle-orm-patterns/SKILL.md), [postgresql-table-design](../skills/postgresql-table-design/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md) |
| 2 Contracts | [zod](../skills/zod/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md) |
| 3 Scoring | [typescript-expert](../skills/typescript-expert/SKILL.md), [zod](../skills/zod/SKILL.md), [security](../skills/security/SKILL.md) |
| 4 Repository | [drizzle-orm-patterns](../skills/drizzle-orm-patterns/SKILL.md), [postgresql-table-design](../skills/postgresql-table-design/SKILL.md), [onion-architecture](../skills/onion-architecture/SKILL.md), [security](../skills/security/SKILL.md) |
| 5 Helpers | [onion-architecture](../skills/onion-architecture/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md), [zod](../skills/zod/SKILL.md) |
| 6 Service | [onion-architecture](../skills/onion-architecture/SKILL.md), [fastify-best-practices](../skills/fastify-best-practices/SKILL.md), [security](../skills/security/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md) |
| 7 Routes + register | [fastify-best-practices](../skills/fastify-best-practices/SKILL.md), [onion-architecture](../skills/onion-architecture/SKILL.md), [zod](../skills/zod/SKILL.md), [security](../skills/security/SKILL.md) |
| 8 Seed | [drizzle-orm-patterns](../skills/drizzle-orm-patterns/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md) |
| 9 API client | [typescript-expert](../skills/typescript-expert/SKILL.md), [next-best-practices](../skills/next-best-practices/SKILL.md) |
| 10 FindingCard | [frontend-architecture](../skills/frontend-architecture/SKILL.md), [react-best-practices](../skills/react-best-practices/SKILL.md), [next-best-practices](../skills/next-best-practices/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md) |
| 11 Evals tab | [frontend-architecture](../skills/frontend-architecture/SKILL.md), [react-best-practices](../skills/react-best-practices/SKILL.md), [next-best-practices](../skills/next-best-practices/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md) |
| 13 scoring test | [typescript-expert](../skills/typescript-expert/SKILL.md) |
| 14 IT test | [drizzle-orm-patterns](../skills/drizzle-orm-patterns/SKILL.md), [fastify-best-practices](../skills/fastify-best-practices/SKILL.md), [security](../skills/security/SKILL.md) |
| 15,16 client tests | [react-testing-library](../skills/react-testing-library/SKILL.md) |

## 10. Execution order (single-agent)

One implementer runs tasks **1 → 16** in the numbered order. Hard dependencies: contracts (2)
gate everything; scoring (3) is independent of repo/service and can precede them; the backend
must land and typecheck (1-7) before the IT tests (14); the API client (9) gates both UI tasks;
`verify:l06` (12) is authored once its lanes exist but only passes after 13-16. Self-contained
reuse cites (read ONE file each, don't re-explore):
- ReviewInput assembly + `container.llm` resolution → `reviews/run-executor.ts:167-249`.
- Workspace/finding join to mirror → `reviews/repository/review.repo.ts:124-138`.
- `pr_files`→`UnifiedDiff` reconstruction → `reviews/diff-loader.ts:32-44`.
- Route/param/`getContext` shape → `agents/routes.ts:85-113`; rate-limit → `reviews/routes.ts:36`.
- Version snapshot source → `agents/repository.ts:120-146` (`agents.version`).
- Grounding + cost → `reviewer-core/src/grounding.ts:52`, `src/review/run.ts:129,191,216`.
- Tab wiring checklist → `client/INSIGHTS.md:28`; FindingCard action row → `FindingCard.tsx:100-119`.

## 11. Acceptance criteria (runnable)

Reuse each AC's declared `verify:` lane — do not re-decide.
- **Unit** (`cd server && pnpm exec vitest run --exclude '**/*.it.test.ts' eval`): AC-9, AC-10,
  AC-11, AC-12, AC-13, AC-14, AC-15, AC-16, AC-16a.
- **Unit (client)** (`cd client && pnpm exec vitest run FindingCard EvalsTab`): AC-21, AC-22, AC-23.
- **IT** (`cd server && pnpm exec vitest run .it.test` — testcontainers Postgres): AC-1, AC-2,
  AC-3, AC-4, AC-4a, AC-5, AC-6, AC-7, AC-8, AC-17, AC-17a, AC-18, AC-19, AC-20.
- **e2e / gate:** `pnpm verify:l06` green (AC-24), plus `cd server && pnpm typecheck &&
  pnpm lint:arch` (arch: eval imports point inward, no `modules/reviews` import) and
  `cd client && pnpm typecheck`.
- **NFR checks (recorded metrics, manual/e2e):** seeded-set run on a cheap model ≤ $0.10
  (AC-18); a deliberately degraded prompt yields strictly lower precision than the prior run
  (US-7/AC-23).

## 12. Risks / do-not-touch

- **Migrations are regenerate-only** — edit `db/schema/eval.ts`, run `pnpm db:generate`; never
  hand-edit `server/src/db/migrations/**`.
- **`*/vendor/shared/**` are vendored** — apply the identical contract edit to BOTH
  `server/src/vendor/shared/contracts/` and `client/src/vendor/shared/contracts/`; they must stay
  byte-identical (no separate source dir exists in this repo).
- **No cross-module coupling** — the eval module must not import `modules/reviews`; it owns its
  own finding/PR queries (arch lint `no-cross-module-coupling` is an error). Keep Drizzle only in
  the repository layer; the service takes ports via the container.
- **Zero LLM in scoring** — `scoring.ts` must import no adapter/provider; assert it in a test.
- **Nullable-contract-field trap** (`server/INSIGHTS.md:49`) — prefer `.nullish()` for new
  optional `EvalRun`/`EvalRunRecord` fields; else update every fixture in
  `server/test/contracts.test.ts` + client test fixtures.
- **Tab silent-fallback trap** (`client/INSIGHTS.md:28`) — a new tab needs `TABS` + render
  switch + `VALID_TABS` + i18n label, or it silently renders Config.
- **Both implementation-level decisions (§2) are locked in** — `agent_version` is an integer
  column (no FK to `agent_versions`), and case ownership on create is `owner_id = path :id`.
  No outstanding questions before starting.

## 13. Implementer contract

- Read the cited file (§10) BEFORE editing; do not re-explore the codebase.
- One task at a time, in numbered order; invoke the linked skills (§9) before each edit.
- Read `server/INSIGHTS.md` (and `client/INSIGHTS.md` for tasks 9-11) just-in-time before
  working in that package.
- After each backend task: `cd server && pnpm typecheck && pnpm lint:arch` + relevant unit
  tests. After each client task: `cd client && pnpm typecheck` + relevant unit tests.
- Do NOT `git commit` — make edits, run checks, report. Migrations/seed are generated/run by the
  user, not committed by you.
