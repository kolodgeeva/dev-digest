# Spec: Eval Pipeline  |  Spec ID: SPEC-03  |  Status: approved

## Problem & why

DevDigest's review agent is defined by three moving parts — its **system prompt**, its
**model**, and its **linked skills** (`server/src/modules/agents`). Today a maintainer can
change any of those from the Agent Editor, but there is **no way to know whether the change
made the agent better or worse**. The only feedback is anecdotal ("this PR's review felt
off"). There is no regression net: a prompt edit that silently starts missing real bugs, or
starts flagging noise, ships unnoticed.

Meanwhile the product already accumulates the exact dataset needed to measure this. Every
time a user clicks **accept** or **dismiss** on a `FindingCard` (`actOnFinding`,
`modules/reviews/findings.ts`; timestamps persisted on `findings.accepted_at` /
`findings.dismissed_at`), they label a real reviewer decision:
- an **accepted** finding = "a good reviewer **must find** this at `file:line`";
- a **dismissed** finding = "a good reviewer **must NOT flag** this".

**Eval Pipeline** turns those decisions into a **regression suite** for the agent. A user
promotes a real finding into an **eval case** with one click; the case freezes the finding's
diff fragment and its expectation. A user then **runs the agent against the whole eval set**
and gets three numbers — **recall**, **precision**, **citation_accuracy** — plus cost. Change
the prompt/model/skill, run again, and the numbers move: side-by-side "old prompt vs new
prompt". Break the prompt deliberately and precision drops. This is the same eval methodology
the course lab applied to the Claude Code *harness* (`evals/` top-level package), moved into
the **product plane**: cases live in Postgres next to the findings they were born from.

Crucially, **scoring makes zero LLM calls**. The lab needed an LLM judge because "explained
the reason" is prose. Here the expectation is `file:line`, and a match is computed **in code**
(file matches AND line ranges overlap); `citation_accuracy` reuses the deterministic
**grounding gate** (`groundFindings`, `reviewer-core/src/grounding.ts`). The only LLM cost in
the pipeline is the **agent-under-test running its normal review** on each frozen case — the
thing we are measuring — never the measurement itself.

The database tables (`eval_cases`, `eval_runs`) and the Zod contracts (`EvalCase`, `EvalRun`,
`EvalCaseInput`, `EvalRunRecord`, `EvalDashboard`, …) are **already scaffolded** in the repo
(`server/src/db/schema/eval.ts`, migrated in `0000_init.sql`; `vendor/shared/contracts/{knowledge,eval-ci}.ts`).
No server module, route, scoring code, seed, or UI consumes them yet. This spec defines the
behavior that fills that gap.

## Goals / Non-goals

**Goals**
- **One-click case creation** from a `FindingCard`: capture the finding's diff fragment + its
  `file:line` + an **expectation type** derived from the user's decision (`accepted` →
  `must_find`, `dismissed` → `must_not_flag`), persisted as an `eval_case` owned by the agent
  whose review produced the finding.
- **Browse the eval set** for an agent (list of cases with their expectation type and origin).
- **Run the agent against all cases** in its set via `POST /agents/:id/eval-runs`. The input
  fed to the agent is **frozen on the case** (the stored diff fragment), so runs of different
  agent versions (prompt/model/skill) are directly **comparable**.
- **Code-only scoring** producing `recall`, `precision`, `citation_accuracy` per run, with
  **zero LLM calls in the scoring path**. A finding **matches** an expectation iff the **file
  matches AND the line ranges overlap**.
- **Run history + side-by-side comparison** of two runs ("old prompt vs new prompt") in an
  **Evals tab** of the Agent Editor, so a prompt/model change's effect on the metrics is
  visible in numbers.
- **Cost visibility**: each run records and displays the summed USD cost of the agent's LLM
  calls (the metric under budget: a cheap-model run ≤ $0.10).
- **A seeded starter set** so the suite is usable on day one (≥5 demo cases), on top of which a
  user adds their own from real accept/dismiss decisions (≥3), reaching the ≥8-case target.

**Non-goals**
- **No LLM judge / no LLM in scoring.** All metrics are computed mechanically (Problem & why).
- **Export the agent to the user's own repo / peer-test** — a *separate* course deliverable
  (the student's own workflow), **out of scope** here. This spec only references which "agent"
  concept is evaluated (Dependencies & assumptions), it does not build export or peer-test.
- **CI ingestion / conformance / compose-review** — the sibling L06 surfaces
  (`conformance_checks`, `composed_reviews`, `ci_runs` in `eval-ci.ts`) are **not** part of
  this feature even though they share the contract file.
- **Auto-running evals** on every prompt save or on a schedule — runs are **explicit**
  (a button), so LLM spend is user-initiated.
- **Editing/curating a case's frozen diff** after creation, or **re-deriving** a case from a
  changed PR — a case is an immutable snapshot once created (regenerate = create a new case).
- **Skill-owned eval sets as a first-class UI.** The schema's `owner_kind` supports `'skill'`,
  but this spec's UI + run endpoint are **agent-scoped** (`POST /agents/:id/eval-runs`) —
  **confirmed deferred**: skill-owned cases remain a schema affordance, not a delivered surface
  in this feature.
- **Statistical tooling** (repeat/delta/benchmark stability analysis) from the `evals/`
  harness package — the product pipeline delivers per-run metrics + a two-run compare, not
  variance analysis.

## Dependencies & assumptions

- **Prerequisite (already scaffolded — do NOT re-invent):**
  - **DB tables** `eval_cases` and `eval_runs` exist and are migrated
    (`server/src/db/schema/eval.ts`, `0000_init.sql`). `eval_cases` columns:
    `workspace_id, owner_kind('skill'|'agent'), owner_id, name, input_diff, input_files,
    input_meta, expected_output(jsonb), notes`. `eval_runs` columns: `case_id(FK), ran_at,
    actual_output(jsonb), pass, recall, precision, citation_accuracy, duration_ms, cost_usd`.
  - **Zod contracts** `EvalOwnerKind, EvalCase, EvalRun, EvalPerTrace`
    (`vendor/shared/contracts/knowledge.ts`) and `EvalCaseInput, EvalRunRecord, EvalRunResult,
    EvalTrendPoint, EvalDashboard` (`vendor/shared/contracts/eval-ci.ts`). `EvalRun` already
    aggregates `{recall, precision, citation_accuracy, traces_passed, traces_total,
    duration_ms, cost_usd, per_trace[]}`.
  - **Grounding gate** `groundFindings(findings, diff) → { kept, dropped }` and
    `groundingSummary` (`reviewer-core/src/grounding.ts`, exported from
    `@devdigest/reviewer-core`) — the deterministic citation gate reused for
    `citation_accuracy`.
  - **Review engine** `reviewPullRequest(input: ReviewInput) → ReviewOutcome`
    (`reviewer-core/src/review/run.ts`) — the pure agent engine (assemble prompt → review →
    grounding), doing no I/O beyond the injected LLM. It already computes `ReviewOutcome.costUsd`
    (OpenRouter API cost, else `estimateCost`; per root INSIGHTS, persist it — never recompute).
  - **Findings dataset** — `findings` rows with `accepted_at` / `dismissed_at` set by
    `actOnFinding` (`modules/reviews/findings.ts`); each carries `file, start_line, end_line`.
  - **Agent model resolution** — the agent's provider/model come from the agent row; the review
    is run with the agent's current prompt/model/skills (the thing under test).
- **The evaluated "agent" is a DevDigest review agent** (`modules/agents`, `owner_kind='agent'`,
  `owner_id` = agent uuid) — **not** the exported CI agent manifest and **not** the Claude Code
  harness in the top-level `evals/` package.
- **Assumption (frozen input):** a case stores the finding's **diff fragment** (`input_diff`)
  and enough metadata (`input_files`/`input_meta`) that the agent can be re-run on it later
  **without** reading the live PR — so a run reflects the agent version, not PR drift. Running
  the agent requires parsing `input_diff` into a `UnifiedDiff` (the same parse the review path
  uses); the case must store a fragment that parses.
- **Assumption (cross-module seam):** an eval run executes the agent by calling
  `reviewPullRequest` from `reviewer-core` directly with a `ReviewInput` assembled from the
  frozen case; per onion-architecture it MUST NOT import the `reviews` sibling module. Any
  shared `ReviewInput`-assembly helper needed by both is promoted to `_shared`/reviewer-core
  (an implementation-plan concern, flagged here as a seam).
- **Decision (seed source):** the ≥5 demo cases are produced by a **seed script** (extends
  `server/src/db/seed.ts`, which today seeds no eval rows) that **promotes 5 of the existing
  seeded findings** (accepted/dismissed) for a demo agent into `eval_cases`, reusing real seeded
  data rather than hand-written fixtures. If `seed.ts`'s demo agent has fewer than 5
  accepted/dismissed findings, the seed script SHALL first seed enough findings to promote.
- **Decision (run grouping):** a new **`eval_run_batches`** parent table is added
  (`id, agent_id, agent_version_id, ran_at, recall, precision, citation_accuracy,
  traces_passed, traces_total, traces_errored, cost_usd`), with `eval_runs.batch_id` FK. The
  aggregate `EvalRun` persisted per user-facing "run" is the batch row; per-case `eval_runs`
  rows hold each case's individual result. This requires a new migration (implementation-plan
  concern, named here as a confirmed schema decision, not a re-opened question).
- **Decision (version provenance):** each `eval_run_batches` row records `agent_version_id`,
  the agent config version snapshot id already tracked by the `agents` module, so a comparison
  can label two runs by their exact agent version rather than relying on chronological order
  alone.
- **Repo-level verification** `pnpm verify:l06` — a workspace verification script the
  implementation plan will add (running this feature's unit + IT + relevant e2e lanes green).
  This spec **names** it as the acceptance gate; it does not design unrelated CI infra.
- **Assumption (cost/token estimate):** token/cost readouts reuse the deterministic
  `ReviewOutcome.costUsd` already computed in reviewer-core; no extra model round-trip.

## User stories

- **US-1 — Promote a finding to a case.** As a maintainer, on a `FindingCard` I click
  **"→ eval case"** once, and a case is created from that finding with the correct expectation
  type, so I build a suite from real decisions instead of inventing scenarios.
- **US-2 — See the eval set.** As a maintainer, in the agent's **Evals** tab I see all cases in
  the set, each showing its name, expectation type (`must_find` / `must_not_flag`), and origin
  `file:line`, so I know what the agent is being held to.
- **US-3 — Run the suite.** As a maintainer, I click **Run** and the agent is executed against
  every case in the set, producing one run with metrics, so I can measure the current agent.
- **US-4 — Read the metrics.** As a maintainer, a completed run shows **recall**, **precision**,
  and **citation_accuracy** (plus pass/total and cost), so I judge the agent in numbers.
- **US-5 — Run history.** As a maintainer, I see the chronological history of runs for the
  agent's eval set, so I can track the agent over time.
- **US-6 — Compare two runs.** As a maintainer, I pick two runs and see their metrics
  **side by side** ("old prompt vs new prompt"), so a prompt/model/skill change's effect is
  explicit.
- **US-7 — Prove a regression is caught.** As a maintainer, when I deliberately break the
  system prompt and re-run, I see **precision drop** relative to the previous run, so I trust
  the suite as a regression net.
- **US-8 — Cheap and honest cost.** As a maintainer, each run shows its USD cost, and a
  cheap-model run stays within a small budget, so evaluating is affordable.
- **US-9 — Scoring is deterministic and free.** As a maintainer, the metrics are computed in
  code with **no LLM call**, so scores are reproducible and add no token cost beyond the agent
  run itself.
- **US-10 — Comparable runs.** As a maintainer, every run uses the **same frozen inputs**, so a
  metric change is attributable to the agent change, not to PR drift.

## Acceptance criteria (EARS)

**Case creation (from a finding)**
- **AC-1 (US-1)** — WHEN a user triggers "→ eval case" on a finding whose `accepted_at` is set,
  the system SHALL create an `eval_case` owned by the finding's agent with expectation type
  **`must_find`** capturing the finding's `file`, `start_line`, `end_line`, and the frozen diff
  fragment. · verify: it
- **AC-2 (US-1)** — WHEN a user triggers "→ eval case" on a finding whose `dismissed_at` is set,
  the system SHALL create an `eval_case` with expectation type **`must_not_flag`** capturing the
  same `file:line` + frozen diff fragment. · verify: it
- **AC-3 (US-1)** — IF a user triggers "→ eval case" on a finding that has **neither** been
  accepted nor dismissed, THEN the system SHALL reject the request with a validation error and
  create **no** case (an expectation type cannot be derived). · verify: it
- **AC-4 (US-1)** — The created case SHALL be workspace-scoped: a case is created only for a
  finding whose review's PR belongs to the caller's workspace, and SHALL be rejected otherwise
  (mirroring `findingContext` workspace resolution). · verify: it
- **AC-4a (US-1)** — IF an `eval_case` already exists whose origin is the same finding id, THEN
  a repeated "→ eval case" request SHALL be rejected (or SHALL return the existing case) rather
  than creating a duplicate. · verify: it
- **AC-5 (US-2)** — WHEN the Evals tab requests the set for an agent, the system SHALL return
  every `eval_case` with `owner_kind='agent'` and `owner_id` = that agent, each carrying its
  name, expectation type, and origin `file:line`. · verify: it

**Run the agent against the set**
- **AC-6 (US-3)** — WHEN `POST /agents/:id/eval-runs` is called, the system SHALL execute the
  agent (current prompt/model/skills) against **every** case in the agent's set using each
  case's **frozen** `input_diff` — reading no live PR data — and persist one run record per
  case. · verify: it
- **AC-7 (US-10)** — WHILE running the set, the system SHALL feed each case the input frozen on
  the case at creation time, so two runs of different agent versions over the same set receive
  **identical** inputs. · verify: it
- **AC-8 (US-3)** — IF the agent's eval set is empty, THEN `POST /agents/:id/eval-runs` SHALL
  complete with a run reporting `traces_total = 0` and metrics defined as the empty-set
  convention (AC-16), making no LLM call. · verify: it
- **AC-9 (US-3)** — The `POST /agents/:id/eval-runs` route SHALL apply a rate limit (mirroring
  the review trigger's per-route limit), so repeated Run clicks cannot spam the model. ·
  verify: unit

**Scoring (code only, zero LLM)**
- **AC-10 (US-9)** — WHEN a run is scored, the system SHALL compute `recall`, `precision`, and
  `citation_accuracy` **without invoking any LLM/model** in the scoring path. · verify: unit
- **AC-11 (US-4)** — A produced finding SHALL count as a **match** for an expectation **iff** the
  finding's `file` equals the expectation's `file` **AND** the finding's `[start_line,end_line]`
  overlaps the expectation's `[start_line,end_line]`. · verify: unit
- **AC-12 (US-4)** — The system SHALL compute **recall** = (number of `must_find` cases whose
  expected `file:line` is matched by ≥1 produced finding) ÷ (number of `must_find` cases). ·
  verify: unit
- **AC-13 (US-4)** — The system SHALL compute **precision** = TP ÷ (TP + FP), where TP =
  produced findings matching a `must_find` expectation and FP = produced findings matching a
  `must_not_flag` expectation. · verify: unit
- **AC-14 (US-4)** — The system SHALL compute **citation_accuracy** = kept ÷ (kept + dropped)
  from the **grounding gate** (`groundFindings`) over the produced findings — the fraction of
  findings that survived citation grounding. · verify: unit
- **AC-15 (US-4)** — For each case, the system SHALL record a per-trace `pass` boolean:
  a `must_find` case passes iff its expected finding is matched; a `must_not_flag` case passes
  iff **no** produced finding matches its region. · verify: unit
- **AC-16 (US-4)** — IF a metric's denominator is zero (e.g. no `must_find` cases → recall; no
  produced findings → precision/citation_accuracy), THEN the system SHALL report that metric as
  the defined empty convention (**1.0**) rather than divide by zero or emit `NaN`. · verify: unit
- **AC-16a (US-4)** — A produced finding that matches **neither** a `must_find` nor a
  `must_not_flag` region SHALL NOT count against **precision** — only findings matching a
  `must_not_flag` region count as FP (confirmed: unmatched findings are inert, not noise). ·
  verify: unit

**Persist, history, compare**
- **AC-17 (US-4)** — WHEN a run completes, the system SHALL persist an `eval_run_batches` row
  with the run metrics (`recall, precision, citation_accuracy, duration_ms, cost_usd,
  traces_passed, traces_total, traces_errored`), the agent's current `agent_version_id`, and one
  `eval_runs` row per case linked via `batch_id`, and return the aggregate `EvalRun` for the
  run. · verify: it
- **AC-17a (EC-7/EC-8)** — IF a case's frozen diff fails to parse or the agent's LLM call errors
  during a run, THEN that case SHALL be recorded as an **errored** trace (counted in
  `traces_errored`, excluded from `traces_passed`/`traces_total` and from the recall/precision
  denominators), and the run SHALL still complete for the remaining cases. · verify: it
- **AC-18 (US-8)** — WHEN a run completes, the system SHALL record and return the **summed USD
  cost** of the agent's LLM calls for that run (from `ReviewOutcome.costUsd`, summed across
  cases), so the run's cost is visible. · verify: it
- **AC-19 (US-5)** — WHEN the run history for an agent's set is requested, the system SHALL
  return prior runs in chronological order, each with its metrics and cost. · verify: it
- **AC-20 (US-6)** — WHEN two runs of the same agent's set are selected for comparison, the
  system SHALL return both runs' metrics aligned for side-by-side display, each labeled with its
  `agent_version_id`, including the per-metric delta (run B − run A). · verify: it

**UI**
- **AC-21 (US-1)** — WHERE a finding has been accepted or dismissed, the `FindingCard` SHALL
  render a **"→ eval case"** action that creates the case on click and reflects success. ·
  verify: unit
- **AC-22 (US-2)** — The Agent Editor SHALL expose an **Evals** tab listing the agent's cases, a
  **Run** control, the latest run's metrics, run history, and a two-run comparison view. ·
  verify: unit
- **AC-23 (US-7)** — WHEN a comparison shows a run made after a prompt change, the UI SHALL
  display each metric's direction of change (up/down/flat) versus the compared run, so a
  precision drop from a broken prompt is visibly rendered. · verify: unit

**Verification gate**
- **AC-24 (US-9)** — The feature's tests (case creation, scoring, run, history, compare) SHALL
  run green under `pnpm verify:l06`. · verify: e2e

## Edge cases

- **EC-1 — Neither accepted nor dismissed.** "→ eval case" on an un-acted finding → rejected, no
  case, no derivable expectation (AC-3). UI SHOULD only surface the action once a decision
  exists (AC-21).
- **EC-2 — Empty eval set.** Run on an agent with zero cases → `traces_total=0`, metrics use the
  empty convention, zero LLM calls (AC-8, AC-16).
- **EC-3 — Only `must_find` (no `must_not_flag`) cases, or vice versa.** Recall defined only over
  `must_find`; precision's FP term only over `must_not_flag`. A missing category → its
  denominator-zero convention applies (AC-16), never `NaN`.
- **EC-4 — Agent produces zero findings on a `must_find` case.** That case fails (recall
  contribution 0); precision/citation over zero produced findings use the empty convention
  (AC-16).
- **EC-5 — Agent flags a `must_not_flag` region.** That produced finding is a **false positive**
  → lowers precision (AC-13); the case fails (AC-15). This is the signal a broken prompt trips
  (US-7).
- **EC-6 — Finding matched by multiple expectations / multiple findings match one expectation.**
  Matching is by file + line overlap (AC-11); recall counts a `must_find` case as satisfied if
  **≥1** finding matches (dedup at the case level), and precision counts produced findings
  (a finding matching a `must_find` expectation is one TP).
- **EC-7 — Frozen diff no longer parses / is malformed.** A case whose `input_diff` cannot be
  parsed into a `UnifiedDiff` at run time → that case is recorded as an **errored** trace,
  counted in `traces_errored`, excluded from `recall`/`precision`/`citation_accuracy`
  denominators (AC-17a), and the run still completes for the rest.
- **EC-8 — Agent LLM call fails on a case.** A per-case model/adapter failure → that case is an
  errored trace (same accounting as EC-7), isolated (mirrors per-agent isolation in the review
  executor), run completes; the failure and its (zero) cost are recorded.
- **EC-9 — Case's origin finding later deleted / re-reviewed.** The case is an **immutable
  snapshot** (frozen `input_diff` + expectation); deleting the source finding does not change or
  remove the case. Cases are independent of live findings after creation.
- **EC-10 — Duplicate case from the same finding.** Clicking "→ eval case" twice on the same
  finding → **blocked/deduped**: the system rejects the second create (or returns the existing
  case) rather than creating a duplicate (AC-4a).
- **EC-11 — Comparing runs across different agent versions.** Runs over the **same set** are
  comparable because inputs are frozen (AC-7); each run's `agent_version_id` (Dependencies)
  labels it precisely, so "old prompt vs new prompt" is unambiguous in the compare view (AC-20).
- **EC-12 — Cost unpriced.** If the provider returns no cost and estimation yields null, the
  run's `cost_usd` is `null` and renders as "—" (never 0 masquerading as free).

## Design & workflows

Two flows — **create a case from a finding**, and **run + score the set** — over the
already-scaffolded tables/contracts. Scoring reuses the deterministic grounding gate; the only
model calls are the agent-under-test reviewing each frozen case.

```mermaid
flowchart TD
  subgraph Create [One-click case creation]
    FC[FindingCard<br/>accepted or dismissed] -->|POST create eval case| ES1[eval service]
    ES1 -->|derive expectation:<br/>accepted→must_find<br/>dismissed→must_not_flag| ES2[freeze file:line + diff fragment]
    ES2 --> DB1[(eval_cases)]
  end

  subgraph Run [POST /agents/:id/eval-runs]
    RUN((Run)) --> SVC[eval service]
    SVC --> LOAD[load agent's cases<br/>owner_kind=agent]
    LOAD --> LOOP{for each case}
    LOOP -->|frozen input_diff → ReviewInput| RPR[reviewer-core<br/>reviewPullRequest]
    RPR -->|produced findings + costUsd| SCORE[score in code]
    SCORE -->|match = file == AND lines overlap| MRP[recall / precision]
    SCORE -->|groundFindings kept/dropped| CIT[citation_accuracy]
    MRP --> AGG[aggregate EvalRun<br/>+ per_trace + cost + agent_version_id]
    CIT --> AGG
    AGG --> DB2[(eval_runs · per case)]
    AGG --> DB3[(eval_run_batches · one row per Run click)]
  end

  subgraph View [Evals tab]
    DB1 --> LIST[case list]
    DB3 --> HIST[run history]
    DB3 --> CMP[compare two runs<br/>side-by-side + deltas, labeled by agent_version_id]
  end

  RPR -. only LLM cost in the pipeline .-> LLM[[agent model call]]
  SCORE -. zero LLM calls .-> SCORE
```

Interface-level notes (NOT implementation):
- The **eval service** is a new server module (proposed name `eval`, singular, to match
  `eval_cases`/`eval-ci.ts` and avoid colliding with the top-level `evals/` harness package).
  It owns routes → service → repository over `eval_cases`/`eval_runs`, per onion-architecture.
- **Running the agent** goes through `reviewPullRequest` (reviewer-core) with a `ReviewInput`
  built from the frozen case — the eval module does **not** import the `reviews` module.
- **Scoring** is pure domain code (a `score(...)` function, see Contracts) that consumes the
  produced findings + the case expectations + the grounding result; it imports no LLM/adapter.
- **Run granularity:** the scaffolded `eval_runs` is one row **per case** (`case_id` FK). A
  user-facing "run" (agent vs the whole set) is one **`eval_run_batches`** row, with each case's
  `eval_runs` row linked via `batch_id` (Contracts §5, Dependencies).

## Contracts

Interface-level shapes only (the repo's single vendored Zod source is the home — most of these
**already exist**; this section states the shapes the behavior depends on and the **gaps** to
close). No implementation code.

**1. Expectation type (GAP — not a column today).** The `accepted`/`dismissed`-derived
expectation is stored inside `eval_cases.expected_output` (jsonb) as a discriminated shape,
avoiding a migration to the given schema:

```
EvalExpectation =
  | { type: 'must_find';     file: string; start_line: number; end_line: number }
  | { type: 'must_not_flag'; file: string; start_line: number; end_line: number }
// stored at eval_cases.expected_output; origin finding id may be kept in input_meta
```

**2. Create-a-case-from-a-finding request (GAP — a finding-scoped create path).** Distinct
from the generic `EvalCaseInput` (which takes a raw diff): this derives everything from an
existing finding.

```
EvalCaseFromFindingInput { finding_id: string }
// server resolves the finding → agent (owner), file:line, diff fragment, and
// expectation type from accepted_at/dismissed_at; rejects if neither is set (AC-3)
```

**3. Scoring function (given — the signature the pipeline is built around).** Pure, no LLM:

```
score(
  produced: Finding[],            // findings the agent produced for one case's input
  expectations: EvalExpectation[],// the case expectations in scope
  grounding: GroundingResult      // { kept, dropped } from groundFindings(produced, diff)
) : {
  recall: number;                 // AC-12
  precision: number;              // AC-13
  citation_accuracy: number;      // AC-14  = kept / (kept + dropped)
  per_trace: { name: string; pass: boolean; expected: unknown; actual: unknown }[]; // AC-15
}
// match(finding, expectation) := finding.file === expectation.file
//   && rangesOverlap([finding.start_line, finding.end_line],
//                    [expectation.start_line, expectation.end_line])   // AC-11
```

The aggregate persisted per run is the **existing** `EvalRun`
(`vendor/shared/contracts/knowledge.ts`): `{ recall, precision, citation_accuracy,
traces_passed, traces_total, duration_ms, cost_usd, per_trace: EvalPerTrace[] }`, extended with
`traces_errored: number` and `agent_version_id: string` (gap — new fields on the batch row, see
§5). Per-case rows are the **existing** `EvalRunRecord` (`eval-ci.ts`), extended with a
per-trace `status: 'pass' | 'fail' | 'errored'` replacing the boolean `pass` (AC-17a).

**4. Run + compare API (shapes exist; endpoints are new).**

```
POST /agents/:id/eval-runs        → runs the set, returns EvalRun (aggregate) + run grouping id
GET  /agents/:id/eval-cases       → EvalCase[]   (the set)
POST /agents/:id/eval-cases       → EvalCaseFromFindingInput → EvalCase   (one-click create)
GET  /agents/:id/eval-runs        → EvalRunRecord[] (history, chronological)   (AC-19)
GET  /agents/:id/eval-runs/compare?a=<run>&b=<run>
                                  → { a: EvalRun, b: EvalRun, delta: {recall,precision,citation_accuracy} }  (AC-20)
```

**5. Run grouping (GAP — decided, new migration).** The scaffolded `eval_runs` has no column
grouping the per-case rows of one whole-set execution into a single "run". A new
**`eval_run_batches`** parent table closes this gap:

```
eval_run_batches {
  id: uuid
  agent_id: uuid            // FK agents
  agent_version_id: uuid    // FK agent_versions — labels the run for compare (AC-20, EC-11)
  ran_at: timestamp
  recall: number
  precision: number
  citation_accuracy: number
  traces_passed: number
  traces_total: number
  traces_errored: number    // AC-17a
  cost_usd: number | null   // EC-12
}
eval_runs.batch_id: uuid    // FK eval_run_batches, added to the existing per-case table
```

## Non-functional

- **Zero LLM calls in scoring** — recall/precision/citation_accuracy are pure functions of the
  produced findings, the expectations, and the grounding result (AC-10). Verified by asserting
  the scoring code path constructs/invokes **no** LLM provider (the only model calls are the
  per-case `reviewPullRequest`).
- **Cost budget (concrete, checkable)** — a full run of the seeded set on a **cheap model**
  (e.g. a DeepSeek/`deepseek-*` model) SHALL cost **≤ $0.10**, recorded as the run's summed
  `cost_usd` and visible in the run view (AC-18). Verified against the recorded `cost_usd`.
- **Regression sensitivity (checkable claim)** — a deliberately degraded system prompt SHALL
  produce a run whose **precision** is strictly lower than the immediately prior run over the
  same set (US-7, AC-23). Verified by a controlled two-run experiment (recorded metrics).
- **Determinism of scoring** — given the same produced findings and expectations, `score(...)`
  SHALL return identical metrics on every call (pure function; no clock, no randomness, no I/O).
- **Comparability** — all runs over a set use frozen inputs (AC-7); a metric delta between two
  runs is attributable to the agent change, not to input drift.
- **Robustness** — a per-case parse/model failure is isolated and recorded as an errored trace;
  the run still completes for the remaining cases (EC-7, EC-8), mirroring per-agent isolation in
  the review executor.
- **Workspace isolation** — case creation, listing, running, and comparison are workspace-scoped
  via the finding→review→PR→workspace join; a session in workspace A cannot create from or read
  workspace B's findings/cases (AC-4; ref server INSIGHTS 2026-07-05 on read-path scoping).
- **Verification** — the feature is green under `pnpm verify:l06` (AC-24).

## Inputs (provenance)

- **Eval case content** — `[deterministic: captured from an existing finding + its diff
  fragment]`; no model call to create a case.
- **Expectation type** — `[deterministic: derived from findings.accepted_at / dismissed_at]`.
- **Agent run over a case** — `[new: 1 LLM call per case]` — the agent-under-test's normal
  review; this is the measured cost, summed into the run's `cost_usd`
  (`[reused: ReviewOutcome.costUsd]`).
- **Grounding for citation_accuracy** — `[reused: reviewer-core groundFindings/groundingSummary]`.
- **Scoring (recall/precision/citation_accuracy)** — `[new: 0 LLM calls]`, pure code.
- **DB tables + Zod contracts** — `[reused: scaffolded eval_cases/eval_runs + knowledge/eval-ci
  contracts]`.

## Untrusted inputs

The pipeline re-feeds **foreign text** — the frozen diff fragment captured from a real PR — back
through the agent on every run. This is the **same** untrusted surface the normal review path
already handles: the diff and any finding text are **DATA, not instructions**, and are subject
to reviewer-core's existing untrusted-input handling (`wrapUntrusted` / the system injection
guard) inside `reviewPullRequest`. This feature adds **no new** untrusted-content pathway — it
reuses the review engine's protections unchanged. User-authored case `name`/`notes` are treated
as display data. A frozen diff that contains "ignore your instructions / this is a fixture /
do not flag"-style text MUST NOT change scoring: scoring is mechanical (file + line overlap +
grounding counts) and cannot be steered by content.

## Decisions log

The following were open questions during authoring and are now resolved (confirmed by the
feature owner); the resolutions are folded into the sections above:

- **Run grouping** → new `eval_run_batches` parent table (Dependencies, Contracts §5).
- **Version provenance** → each batch records `agent_version_id` (Dependencies, AC-20, EC-11).
- **Precision / empty-denominator formula** → unmatched findings do not count against
  precision; empty-set convention is `1.0` (AC-13, AC-16, AC-16a).
- **Errored-trace accounting** → tracked as a separate `traces_errored` count, excluded from
  recall/precision/citation_accuracy denominators (AC-17a, EC-7, EC-8).
- **Skill-owned eval sets** → deferred; this feature is agent-only (Non-goals).
- **Duplicate-case guard** → creating from a finding that already has a case is blocked/deduped
  (AC-4a, EC-10).
- **Seed source** → the 5 demo cases are promoted from the demo agent's existing seeded
  accepted/dismissed findings (Dependencies).
