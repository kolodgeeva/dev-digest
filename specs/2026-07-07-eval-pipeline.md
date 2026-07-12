# Spec: Eval Pipeline  |  Spec ID: SPEC-03  |  Status: draft

> **Reopened 2026-07-11 (changes requested).** This spec shipped once (approved
> 2026-07-07, implemented) but a design review on 2026-07-09 found the delivered UI/API
> drifted from the intended design (missing edit endpoint, missing `/eval` dashboard +
> agent-detail pages, missing `EvalCaseModal`, per-case Run/Edit controls, and a
> skill-owned Evals surface). Because this repo's lifecycle has no formal
> `changes-requested` state, Status is set back to **`draft`** for the revision. See the
> **Decisions log** (2026-07-11 entry) for exactly what changed vs. the original approved
> version. Design targets live in `specs/design/eval-pipeline/` (indexed by its `README.md`).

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
  `file:line` + an **`expected_output` array** derived from the user's decision (`accepted` → a
  single-entry expected-findings array; `dismissed` → the empty array `[]`, expect zero),
  persisted as an `eval_case` owned by the agent whose review produced the finding.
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

**Goals added in the 2026-07-11 revision** (reconciling the design review — see Decisions log):
- **Edit a case's editable fields** via `PUT /agents/:id/eval-cases/:caseId`: its **name**,
  **`expected_output`**, and **notes** — the case's **frozen `input_diff` stays immutable**
  (the prior "immutable snapshot" Non-goal is narrowed, not dropped: only the input is frozen,
  metadata/expectation are curatable). Powers the **Edit** button (US-11).
- **Manually author a new case** with **no origin finding** ("New eval case"): a hand-written
  input (diff/files/PR-meta) + `expected_output`, owned by the agent, for scenarios not born
  from an accept/dismiss decision (US-12).
- **Run a single case** on demand (per-case **Run**, and the modal's **Run case** / **Run on
  save**), separate from running the whole set (US-13).
- **`EvalCaseModal`** — a create/edit modal, pre-filled from a finding (or from an existing
  case), with an **Input** view (Diff / Files / PR meta tabs), an **Expected output** editor,
  a last-run status line, a **Run on save** toggle, and **Cancel / Run case / Save** actions.
  Replaces the current no-modal direct `onCreateEvalCase()` call on `FindingCard` (US-1, US-11,
  US-12) — target `specs/design/eval-pipeline/09-target-evalcasemodal.png`.
- **Rework the Agent Editor Evals tab**: **per-case Run / Edit / Delete** controls, a **"New
  eval case"** header button, a pass/fail indicator and per-case last-run summary, plus the
  existing metric tiles (US-13) — target `.../08-target-agenteditor-evalstab.png`.
- **Skill-owned eval sets as a first-class surface** (this **reverses** the prior Non-goal). The
  `SkillEditor` gains an **Evals** tab mirroring the Agent Editor's (list of the skill's cases,
  per-case Run/Edit/Delete, metrics), backed by **skill-scoped** list/run/create/edit/delete
  behavior in the eval module (the schema already carries `owner_kind='skill'`; the current
  service/repository hardwire `'agent'`, so this needs real backend work, not just UI) (US-14).
- **Dedicated Eval Dashboard route** `/eval` — a cross-agent overview: every reviewer agent
  with its aggregated recall / precision / citation_accuracy + a per-agent trend sparkline, and
  a **"Recent eval runs · all agents"** table linking to each run's agent detail (US-15) —
  target `.../05-target-eval-dashboard.png`. This is a **new surface**, distinct from the
  in-editor Evals tab (AC-22).
- **Agent eval detail route** `/eval/[agentId]` — metric cards with deltas vs. the prior run, a
  **metric-trend line chart** (recall/precision/citation over runs), and a **runs table with
  row-select checkboxes** feeding a two-run **Compare runs** modal (US-16) — targets
  `.../06-target-agent-eval-detail-page.png` and `.../07-target-compare-runs-modal.png`.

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
- **Editing a case's frozen `input_diff`** after creation, or **re-deriving** a case from a
  changed PR — the **input** of a case remains an immutable snapshot (regenerate the input =
  create a new case). **Narrowed in the 2026-07-11 revision:** editing a case's **name /
  `expected_output` / notes** is now IN scope (a Goal, AC-25); only the frozen diff/files/PR-meta
  **input** stays immutable. A manually-authored case (US-12) sets its input **at creation**;
  once saved, that input is likewise frozen.
- ~~**Skill-owned eval sets as a first-class UI.**~~ **REVERSED in the 2026-07-11 revision** —
  skill-owned eval sets are now a delivered surface (Goals above; US-14; AC-29..31, AC-35). The
  `SkillEditor` gets an Evals tab and the eval module gains skill-scoped endpoints. Only
  `owner_kind ∈ {'agent','skill'}` is in scope; the CI-agent manifest and the top-level `evals/`
  harness remain out (below).
- **Statistical tooling** (repeat/delta/benchmark stability analysis) from the `evals/`
  harness package — the product pipeline delivers per-run metrics + a two-run compare, not
  variance analysis.
- **Version pinning / "Promote v7"** — the target Compare-runs modal
  (`.../07-target-compare-runs-modal.png`) shows a **"Promote v7"** action that pins an agent
  config version as the live one. This touches the `agents` version model, not the eval pipeline,
  and is **deferred out of scope as a Non-goal** (DECIDED 2026-07-11 — firm, not tentative).
  Rendering the **system-prompt diff** in the compare modal (old vs new prompt text) is likewise a
  Non-goal, since it exists only to justify a promote decision. The Compare-runs modal in this
  spec shows per-metric deltas + cost (AC-20/AC-37) and does **not** render a prompt diff or a
  Promote action; both are candidates for a future spec.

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
  `server/src/db/seed.ts`) that **promotes 5 of the existing seeded findings** (accepted/dismissed)
  for a demo agent into `eval_cases`, reusing real seeded data rather than hand-written fixtures.
  If `seed.ts`'s demo agent has fewer than 5 accepted/dismissed findings, the seed script SHALL
  first seed enough findings to promote. **Updated 2026-07-11:** the seed now writes
  `expected_output` in the canonical **`ExpectedFinding[]`** shape (Contracts §1) — accepted →
  single-entry array, dismissed → `[]` — so `db:seed` regenerates the demo set in the new form.
  The prior seed wrote the old single-union `EvalExpectation`; because the seed is idempotent and
  re-runnable, no data migration is needed for demo rows, and any already-persisted old-union rows
  (seeded or user-promoted) are handled by the read-time normalize shim (Contracts §1), not a
  destructive migration.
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
- **Prerequisite for the 2026-07-11 revision (already scaffolded):** the dashboard contracts
  **`EvalDashboard`** and **`EvalTrendPoint`** (`vendor/shared/contracts/eval-ci.ts`), the
  generic **`EvalCaseInput`** (owner-parameterized create/update payload), and **`EvalRunResult`**
  (single-case run result) already exist and are unconsumed — the new pages/endpoints wire them
  up rather than adding contracts. **`EvalCaseEditInput`** (curation subset) is the one new
  contract (Contracts §6).
- **Assumption (skill-owner seam):** skill-scoped routes need a workspace guard analogous to the
  agent path's `agentsRepo.getById(workspaceId, id)` — i.e. a `skillsRepo` ownership check — and
  the eval repository's currently-hardcoded `owner_kind='agent'` filters generalized to accept an
  owner kind. The eval module already lives beside `agents`; per onion-architecture it MUST NOT
  import the `skills` sibling module — a shared skill-lookup goes through the container/`_shared`
  (implementation-plan concern, named here as a seam).
- **Assumption (skill run semantics):** running a skill's eval set exercises `reviewPullRequest`
  with **that skill applied** to the review input; how a bare skill (not attached to an agent)
  resolves a provider/model for its run is an implementation detail the plan must pin down (e.g.
  a default review model), flagged here so it isn't assumed silently.

## User stories

- **US-1 — Promote a finding to a case.** As a maintainer, on a `FindingCard` I click
  **"→ eval case"** once, and a case is created from that finding with the correct expectation
  type, so I build a suite from real decisions instead of inventing scenarios.
- **US-2 — See the eval set.** As a maintainer, in the agent's **Evals** tab I see all cases in
  the set, each showing its name, its expected output (a findings array, or empty `[]` =
  expect-zero), and origin `file:line`, so I know what the agent is being held to.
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

*Added in the 2026-07-11 revision:*
- **US-11 — Edit a case.** As a maintainer, I click **Edit** on a case and a modal opens
  pre-filled with its data; I adjust its **name** and **expected output** (its frozen input is
  shown read-only) and Save, so I can correct/curate a case without deleting and re-promoting it.
- **US-12 — Author a case by hand.** As a maintainer, I click **"New eval case"** and author a
  case from scratch — its input (diff/files/PR meta) and expected output — with **no origin
  finding**, so I can add scenarios the accept/dismiss stream never produced.
- **US-13 — Run one case.** As a maintainer, I click **Run** on a single case (or **Run case**
  in the modal / toggle **Run on save**) and only that case executes, so I can iterate on one
  case without paying to run the whole set.
- **US-14 — Skill eval set.** As a maintainer editing a **skill**, I open its **Evals** tab and
  see, run, edit, and delete the skill's own eval cases with the same metrics, so a skill's
  contribution to review quality is measurable, not just an agent's.
- **US-15 — Cross-agent dashboard.** As a maintainer, I open the **Eval Dashboard** (`/eval`)
  and see every reviewer agent with its recall/precision/citation_accuracy and a recent-runs
  feed across all agents, so I can triage which agent regressed without opening each editor.
- **US-16 — Agent detail page.** As a maintainer, I open an agent's eval detail
  (`/eval/[agentId]`) and see metric cards with deltas, a metric-trend chart over runs, and a
  runs table where I select two rows to open a **Compare runs** modal, so I can inspect one
  agent's trajectory on a full-page surface.

## Acceptance criteria (EARS)

**Case creation (from a finding)**
- **AC-1 (US-1)** — WHEN a user triggers "→ eval case" on a finding whose `accepted_at` is set,
  the system SHALL create an `eval_case` owned by the finding's agent whose `expected_output` is a
  **single-entry `ExpectedFinding[]`** capturing the finding's `file`, `start_line`, `end_line`
  (and its `severity`/`category`/`title`), plus the frozen diff fragment. · verify: it
- **AC-2 (US-1)** — WHEN a user triggers "→ eval case" on a finding whose `dismissed_at` is set,
  the system SHALL create an `eval_case` whose `expected_output` is the **empty array `[]`**
  (expect zero findings), capturing the same frozen diff fragment. · verify: it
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
  name, its `expected_output` array (empty `[]` = expect-zero), and origin `file:line`. ·
  verify: it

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
- **AC-11 (US-4)** — A produced finding SHALL count as a **match** for an **expected-finding
  entry** **iff** the finding's `file` equals the entry's `file` **AND** the finding's
  `[start_line,end_line]` overlaps the entry's `[start_line, end_line]` (an entry with only
  `start_line` is treated as the range `[start_line, start_line]`); the entry's
  `severity`/`category`/`title` do NOT affect the match. · verify: unit
- **AC-12 (US-4)** — The system SHALL compute **recall** = (number of **expected-finding
  entries**, across all cases, matched by ≥1 produced finding of their own case) ÷ (total number
  of expected-finding entries across all cases). Empty-array (`[]`) cases contribute zero entries
  and do not affect recall. · verify: unit
- **AC-13 (US-4)** — The system SHALL compute **precision** = TP ÷ (TP + FP), where TP =
  produced findings that match ≥1 expected entry of their own case, and FP = produced findings on
  a case whose expected array is **empty (`[]`)** (an expect-zero case — every finding it produces
  is a false positive). · verify: unit
- **AC-14 (US-4)** — The system SHALL compute **citation_accuracy** = kept ÷ (kept + dropped)
  from the **grounding gate** (`groundFindings`) over the produced findings — the fraction of
  findings that survived citation grounding. · verify: unit
- **AC-15 (US-4)** — For each case, the system SHALL record a per-trace `pass` boolean: a case
  with a **non-empty** expected array passes iff **EVERY** expected entry is matched by ≥1
  produced finding; a case with an **empty** expected array (`[]`) passes iff the agent produced
  **no** finding for it. · verify: unit
- **AC-16 (US-4)** — IF a metric's denominator is zero (e.g. no expected-finding entries anywhere
  → recall; TP + FP = 0 → precision; no grounded findings → citation_accuracy), THEN the system
  SHALL report that metric as the defined empty convention (**1.0**) rather than divide by zero or
  emit `NaN`. · verify: unit
- **AC-16a (US-4)** — A produced finding on a **non-empty-expectation** case that matches **none**
  of that case's expected entries SHALL NOT count against **precision** — only findings on an
  **empty-expectation (`[]`)** case count as FP (confirmed: extra findings on a must-find case are
  inert, not noise). · verify: unit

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
  render a **"Turn into eval case"** action that, on click, **opens the `EvalCaseModal`
  pre-filled from that finding** (input diff/file:line + derived expectation) — **revised**: it
  no longer calls create directly; creation happens on the modal's Save/Run case (AC-32). ·
  verify: unit
- **AC-22 (US-2, US-13)** — The Agent Editor SHALL expose an **Evals** tab showing the agent's
  latest metric tiles (recall, precision, citation_accuracy, traces-passed), a **"Run all evals"**
  control, a **"New eval case"** control, and the case list where **each case row exposes Run,
  Edit, and Delete** controls and a pass/fail indicator. **Revised:** run history and the two-run
  comparison move to the dedicated agent-detail route (AC-37); the tab links to it via a **"View
  full dashboard →"** affordance. · verify: unit
- **AC-23 (US-7)** — WHEN a comparison shows a run made after a prompt change, the UI SHALL
  display each metric's direction of change (up/down/flat) versus the compared run, so a
  precision drop from a broken prompt is visibly rendered. · verify: unit

**Edit, manual create, single-case run (added 2026-07-11)**
- **AC-25 (US-11)** — WHEN `PUT /agents/:id/eval-cases/:caseId` is called with a new **name**,
  **`expected_output`**, and/or **notes**, the system SHALL update those fields on the case and
  return the updated `EvalCase`, while leaving the case's frozen **`input_diff` / `input_files` /
  `input_meta` unchanged**. · verify: it
- **AC-26 (US-11)** — IF the edit request attempts to change the case's `input_diff` /
  `input_files` / `input_meta` (the frozen input), THEN the system SHALL ignore/reject those
  fields (the input is immutable — Non-goals), so an edit cannot silently re-freeze a different
  input under the same case id. · verify: it
- **AC-27 (US-11/EC-13)** — WHEN a case with prior run history is edited, the system SHALL
  **retain** its existing `eval_runs` rows (an edit does not delete run history), so past runs
  remain viewable; the run history is not retroactively re-scored against the new expectation.
  · verify: it
- **AC-28 (US-12)** — WHEN a "New eval case" is created with a hand-authored input + expected
  output (no `finding_id`), the system SHALL persist an `eval_case` owned by the agent with
  **no origin finding** in `input_meta`, and it SHALL appear in the agent's set (AC-5). ·
  verify: it
- **AC-29 (US-13)** — WHEN a single case is run (per-case Run / modal Run case), the system
  SHALL execute the owning agent against **only that case's** frozen input, score it in code
  (same rules as AC-11..16), persist one `eval_runs` row, and return that case's result
  (`EvalRunResult`) — without running the rest of the set. · verify: it
- **AC-30 (US-13)** — WHERE the `EvalCaseModal`'s **"Run on save"** toggle is on, Save SHALL
  persist the case **and then** run that single case (AC-29) in one action; WHERE it is off,
  Save SHALL persist only. · verify: unit

**Skill-owned eval sets (added 2026-07-11 — reverses the prior Non-goal)**
- **AC-31 (US-14)** — The eval module SHALL support `owner_kind='skill'` end-to-end: listing,
  creating (from a finding **or** hand-authored), editing, deleting, and running a skill's eval
  cases via **skill-scoped** endpoints, workspace-scoped to the caller (mirroring the agent
  path). · verify: it
- **AC-32 (US-14)** — WHEN a skill's eval set is run, the system SHALL execute the **review
  engine with that skill linked/applied** against each case's frozen input and score in code
  (AC-10..16), so the metrics reflect the skill under test. · verify: it
- **AC-33 (US-14)** — The `SkillEditor` SHALL expose an **Evals** tab mirroring the Agent
  Editor's (case list with per-case Run/Edit/Delete, a "New eval case" control, and the latest
  metric tiles), reading/writing the skill-scoped endpoints (AC-31). · verify: unit

**`EvalCaseModal` (added 2026-07-11)**
- **AC-34 (US-1/US-11/US-12)** — The `EvalCaseModal` SHALL render an editable **Name**, an
  **Input** view with **Diff / Files / PR meta** tabs (read-only when editing a
  finding-promoted case; editable when authoring a new case), an **Expected output** editor with
  a validity indicator and a **"Finding skeleton"** helper, an inline **last-run status** line,
  a **"Run on save"** toggle, and **Cancel / Run case / Save** actions. · verify: unit
- **AC-35 (US-1/US-12)** — WHEN the modal is opened from a finding, its fields SHALL be
  pre-filled from that finding (input diff, file:line, derived expectation); WHEN opened via
  "New eval case", the fields SHALL start empty for hand-authoring. · verify: unit

**Eval Dashboard + agent detail pages (added 2026-07-11 — new surfaces)**
- **AC-36 (US-15)** — The **workspace-level** route `/eval` (not repo-scoped) SHALL render a list
  of the workspace's reviewer agents,
  each with its aggregated **recall / precision / citation_accuracy** (and a trend sparkline),
  plus a **"Recent eval runs · all agents"** table whose rows link to the corresponding agent's
  eval detail. · verify: unit
- **AC-37 (US-16)** — The route `/eval/[agentId]` SHALL render metric cards with **deltas vs.
  the prior run**, a **metric-trend line chart** (recall/precision/citation over runs), and a
  **runs table with row-select checkboxes**; selecting exactly two rows and invoking **Compare**
  SHALL open the two-run **Compare runs** modal (per-metric deltas + cost, AC-20). · verify:
  unit
- **AC-38 (US-15/US-16)** — The dashboard/detail pages SHALL be backed by read endpoints
  returning the already-scaffolded **`EvalDashboard`** shape (per-owner `current` metrics,
  `delta`, `trend[]`, `recent_runs[]`, `alert`) for an agent, and a cross-agent summary for
  `/eval`; these read paths make **no LLM call**. · verify: it

**Verification gate**
- **AC-24 (US-9)** — The feature's tests (case creation, edit, manual create, single + full-set
  run, scoring, history, compare, skill-scoped, dashboard) SHALL run green under
  `pnpm verify:l06`. · verify: e2e

## Edge cases

- **EC-1 — Neither accepted nor dismissed.** "→ eval case" on an un-acted finding → rejected, no
  case, no derivable expectation (AC-3). UI SHOULD only surface the action once a decision
  exists (AC-21).
- **EC-2 — Empty eval set.** Run on an agent with zero cases → `traces_total=0`, metrics use the
  empty convention, zero LLM calls (AC-8, AC-16).
- **EC-3 — Only cases with expected entries (no expect-zero cases), or vice versa.** Recall is
  defined only over expected-finding entries; precision's FP term only over empty-expectation
  (`[]`) cases. A missing category → its denominator-zero convention applies (AC-16), never `NaN`.
- **EC-4 — Agent produces zero findings on a case that expects entries.** That case fails (its
  expected entries go unmatched → recall contribution 0); precision/citation over zero produced
  findings use the empty convention (AC-16).
- **EC-5 — Agent flags a finding on an expect-zero (`[]`) case.** That produced finding is a
  **false positive** → lowers precision (AC-13); the case fails (AC-15). This is the signal a
  broken prompt trips (US-7).
- **EC-6 — One entry matched by multiple findings / one finding matches multiple entries.**
  Matching is by file + line overlap (AC-11); recall counts an expected entry as satisfied if
  **≥1** finding matches it (dedup at the entry level), and precision counts produced findings
  (a finding matching an expected entry is one TP). A case with multiple expected entries passes
  only when **all** its entries are individually matched (AC-15).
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

*Added in the 2026-07-11 revision:*
- **EC-13 — Editing a case that has run history (RESOLVED 2026-07-11).** An edit to a case's
  name/`expected_output` keeps its prior `eval_runs` rows **exactly as they are** (AC-27); those
  historical runs were scored against the **old** expectation and are **not** re-scored, flagged,
  or reset — and the UI gives them **no special treatment**. Comparing a pre-edit run to a
  post-edit run is accepted as "apples vs oranges" with **no mitigation**: runs are labeled by
  `agent_version_id` (Dependencies), and the reader interprets a cross-edit comparison at their
  own discretion. The system deliberately does not track a per-case expectation version.
- **EC-14 — `expected_output` representation (RESOLVED 2026-07-11).** The canonical shape is the
  design's **JSON array of expected findings** (`ExpectedFinding[]`, Contracts §1), not the old
  single-region `EvalExpectation` union. `[]` means **"expect 0 findings in scope"** (the former
  `must_not_flag`); a non-empty array asserts one-or-more must-find regions. Legacy single-union
  rows are normalized at read time (Contracts §1). **One behavioral consequence:** a legacy
  region-scoped `must_not_flag` (which only penalized findings inside its region) normalizes to a
  whole-case `[]` (which penalizes **any** produced finding on that case). Because each case's
  frozen `input_diff` is a single fragment centered on that region, the two are equivalent in
  practice; where they differ, the new whole-case semantics wins (it is the canonical rule).
- **EC-15 — Invalid hand-authored input.** A manually-authored "New eval case" whose
  `input_diff` does not parse into a `UnifiedDiff`, or whose `expected_output` is not valid
  JSON, SHALL be rejected at Save with a validation error (never persisted in a state that would
  make every future run of it an errored trace by construction).
- **EC-16 — Skill with no linked agent / no context.** Running a **skill's** eval set exercises
  the review engine with that skill applied; if the skill has no body/context yet, the run still
  completes and its metrics reflect an empty-skill baseline (not an error). The skill run does
  not require the skill to be linked to any agent.
- **EC-17 — Dashboard/detail with zero runs.** `/eval` and `/eval/[agentId]` for an
  owner that has never run SHALL render an **empty/first-run state** (no chart, "no runs yet"),
  not an error or a division-by-zero metric (reuses the AC-16 empty convention for `current`).

## Design & workflows

Two flows — **create a case from a finding**, and **run + score the set** — over the
already-scaffolded tables/contracts. Scoring reuses the deterministic grounding gate; the only
model calls are the agent-under-test reviewing each frozen case.

```mermaid
flowchart TD
  subgraph Create [One-click case creation]
    FC[FindingCard<br/>accepted or dismissed] -->|POST create eval case| ES1[eval service]
    ES1 -->|derive expected_output:<br/>accepted→single-entry array<br/>dismissed→empty array| ES2[freeze file:line + diff fragment]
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

### Surfaces & flows added in the 2026-07-11 revision

The design targets in `specs/design/eval-pipeline/` (indexed by its `README.md`) are the source
of truth for these surfaces. Current-vs-target: `04-current-state-findingcard-turn-into-eval-case.png`
is the shipped no-modal state; everything `05`–`09` is target.

- **`EvalCaseModal`** (`09-target-evalcasemodal.png`) — a client component under
  `client/src/app/agents/[id]/_components/AgentEditor/_components/EvalCaseModal/`. Opened from
  `FindingCard`'s "Turn into eval case", from the Evals-tab **Edit** (existing case), or from
  **New eval case** (empty). **Input** (Diff/Files/PR meta) is read-only for a finding-promoted
  or already-saved case (the frozen input); **Name** + **Expected output** are editable; **Run
  case** / **Run on save** trigger a single-case run (AC-29/AC-30).
- **Agent Editor Evals tab** (`08-target-agenteditor-evalstab.png`) — reworked to metric tiles +
  per-case Run/Edit/Delete + "New eval case" + "Run all evals" + a "View full dashboard →" link;
  run history and inline compare **move out** to the detail route (AC-22, AC-37).
- **Eval Dashboard** `/eval` (`05-target-eval-dashboard.png`) and **agent detail**
  `/eval/[agentId]` (`06-...` + `07-target-compare-runs-modal.png`) — new App-Router routes
  under `client/src/app/eval/` (`client/src/app/eval/page.tsx` and
  `client/src/app/eval/[agentId]/page.tsx`). **DECIDED 2026-07-11 — these are workspace-level
  routes** (top-level `/eval`, **not** nested under a repo-scoped path like `/skills-lab/eval`),
  matching the design screenshots and consistent with agents and skills already being
  workspace-level entities; the dashboard is workspace-global, not repo-scoped. Per
  frontend-architecture, page.tsx stays thin and composes route-private `_components`; both read
  the `EvalDashboard` contract via TanStack Query hooks in `client/src/lib/hooks/eval`.

```mermaid
flowchart TD
  subgraph Author [Create / edit a case]
    FC2[FindingCard<br/>Turn into eval case] --> MOD[EvalCaseModal<br/>pre-filled from finding]
    NEW((New eval case)) --> MOD
    EDT((Edit on a case)) --> MOD
    MOD -->|Save · from finding| P1[POST /agents/:id/eval-cases]
    MOD -->|Save · manual| P2[POST /agents/:id/eval-cases · manual body]
    MOD -->|Save · existing| P3[PUT /agents/:id/eval-cases/:caseId<br/>name · expected_output · notes only]
    MOD -->|Run case / Run on save| P4[POST /agents/:id/eval-cases/:caseId/eval-run<br/>single case → EvalRunResult]
  end

  subgraph Surfaces [Read surfaces]
    TAB[Evals tab · agent OR skill<br/>tiles + per-case Run/Edit/Delete] -->|View full dashboard →| DET
    DASH[/eval · all agents<br/>metrics + recent runs] -->|row / agent| DET[/eval/:agentId<br/>cards+deltas · trend chart · runs table]
    DET -->|select 2 runs · Compare| CMP[Compare runs modal<br/>per-metric deltas + cost]
    DASH -. GET dashboard .-> ED[[EvalDashboard contract]]
    DET  -. GET dashboard .-> ED
  end

  subgraph Skill [Skill-owned set]
    SKED[SkillEditor · Evals tab] --> SK[skill-scoped eval endpoints<br/>owner_kind='skill']
  end
```

## Contracts

Interface-level shapes only (the repo's single vendored Zod source is the home — most of these
**already exist**; this section states the shapes the behavior depends on and the **gaps** to
close). No implementation code.

**1. `expected_output` = an array of expected findings (DECIDED 2026-07-11 — the design's
finding-array shape is canonical; supersedes the old single-region `EvalExpectation` union).**
The case's expected output is stored at `eval_cases.expected_output` (jsonb) as a **JSON array
of expected-finding entries**, matching the `EvalCaseModal`'s Expected-output editor
(`09-target-evalcasemodal.png`):

```
ExpectedFinding = {
  file: string
  start_line: number
  end_line?: number          // defaults to start_line; used as [start_line, end_line] by match() (AC-11)
  severity?: Severity        // descriptive/authoring only — NOT used by match() (from the "Finding skeleton" helper)
  category?: FindingCategory // descriptive/authoring only — NOT used by match()
  title?: string             // descriptive/authoring only — NOT used by match()
}

// eval_cases.expected_output : ExpectedFinding[]   (jsonb)
//   []          → "expect ZERO findings in scope" (precision-only case; this is what the old
//                 `must_not_flag` meant — every produced finding on this case is a false positive)
//   [e1, e2, …] → the case passes iff EVERY entry is matched by ≥1 produced finding
//                 (NEW: a single case can now assert MULTIPLE must-find regions)
// origin finding id may be kept in input_meta.
```

Only `file` + `start_line` are load-bearing for scoring; `severity`/`category`/`title` are
captured for display and the modal's **"Finding skeleton"** helper but **do not** participate in
`match()` (the underlying match rule stays file-equal + line-range overlap, AC-11).

**Promotion-from-a-finding → array (AC-1/AC-2):** an **accepted** finding maps to a
single-entry array `[{ file, start_line, end_line, severity, category, title }]` (a must-find
case); a **dismissed** finding maps to the empty array `[]` (an expect-zero / precision-only
case).

**Legacy rows (DECIDED — normalize at read time, no destructive migration).** The 5 seeded demo
cases and any user-promoted cases persisted under the old single-object `EvalExpectation` union
(`{ type: 'must_find' | 'must_not_flag', file, start_line, end_line }`) are coerced to the new
array shape at the scoring/DTO boundary by a **pure, deterministic normalize shim**:
`{type:'must_find', …}` → `[{ file, start_line, end_line }]`; `{type:'must_not_flag', …}` → `[]`.
The seed script (`db:seed`) is updated to emit the new array shape directly, so re-seeding
regenerates the demo cases in the canonical form; the shim only covers already-persisted rows so
old cases keep scoring without a data migration. See EC-14 for the one behavioral consequence of
mapping a region-scoped `must_not_flag` to a whole-case `[]`.

**Dependency for the implementation plan (flag, not resolved here):** the canonical
`ExpectedFinding[]` shape (and the retirement/normalization of `EvalExpectation`) must land in
the single Zod contract source and its **two vendored copies**
(`server/src/vendor/shared/contracts/` and the client's copy), plus `helpers.deriveExpectation`,
`scoring.ts`, `scoring.test.ts`, and `seed.ts`. `expected_output` is already `z.unknown()` on the
wire in both `EvalCase` and `EvalCaseInput`, so this is a scoring/DTO-layer representation change,
not a wire-schema break.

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
  cases: {                        // one entry per eval case in scope
    name: string;
    expected: ExpectedFinding[];  // the case's expected-output array ([] = expect zero)
    produced: Finding[];          // grounded findings the agent produced for THIS case's input
  }[],
  grounding: GroundingCounts      // { kept, dropped } pooled from groundFindings(produced, diff)
) : {
  recall: number;                 // AC-12  — matched expected entries / total expected entries
  precision: number;              // AC-13  — TP / (TP + FP)
  citation_accuracy: number;      // AC-14  — kept / (kept + dropped)
  per_trace: { name: string; pass: boolean; expected: unknown; actual: unknown }[]; // AC-15
}
// match(finding, entry) := finding.file === entry.file
//   && rangesOverlap([finding.start_line, finding.end_line],
//                    [entry.start_line, entry.end_line ?? entry.start_line])   // AC-11
// per case: non-empty expected → passes iff EVERY entry matched (≥1 produced finding each);
//           empty expected []  → passes iff the case produced NO finding (AC-15).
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

**6. Edit / manual-create / single-run / skill / dashboard endpoints (GAP — added 2026-07-11).**
The **contract types already exist** for most of these — the gap is the routes + skill-owner
support in service/repository (both hardwire `'agent'` today).

```
PUT  /agents/:id/eval-cases/:caseId  → EvalCaseEditInput → EvalCase        (AC-25/26)
       // EvalCaseEditInput = { name?, expected_output?, notes? }  — a curation subset of the
       // existing EvalCaseInput. Frozen input (input_diff/files/meta) is NOT accepted here.
POST /agents/:id/eval-cases          → (already from-finding) ALSO accepts a manual body:
       // manual create = EvalCaseInput (already in eval-ci.ts: owner_kind, owner_id, name,
       // input_diff, input_files, input_meta, expected_output, notes). Route resolves owner
       // from :id; body carries no finding_id.  (AC-28)
POST /agents/:id/eval-cases/:caseId/eval-run  → EvalRunResult   (single-case run, AC-29/30)
       // EvalRunResult { run_id, case_id, result: EvalRun } already exists in eval-ci.ts.

// Skill-owned mirror (AC-31..33) — same shapes, owner_kind='skill':
GET    /skills/:id/eval-cases              → EvalCase[]
POST   /skills/:id/eval-cases              → EvalCaseInput (manual) | EvalCaseFromFindingInput → EvalCase
PUT    /skills/:id/eval-cases/:caseId      → EvalCaseEditInput → EvalCase
DELETE /skills/:id/eval-cases/:caseId      → { ok: true }
POST   /skills/:id/eval-runs               → EvalRun
POST   /skills/:id/eval-cases/:caseId/eval-run → EvalRunResult

// Dashboard read paths (AC-36..38) — EvalDashboard + EvalTrendPoint already exist in eval-ci.ts:
GET /agents/:id/eval-dashboard   → EvalDashboard   (agent detail: current, delta, trend[], recent_runs[], alert)
GET /eval/dashboard              → cross-agent summary for /eval:
                                   { agents: Array<{ agent, current, trend[] }>, recent_runs: EvalRunRecord[] }
```

Notes / shape decisions:
- **`EvalCaseEditInput`** is a **new** narrow contract (the curation subset). It deliberately
  excludes the frozen-input fields so AC-26 holds at the type level.
- **`EvalCaseInput.expected_output` / `EvalCaseEditInput.expected_output`** are `z.unknown()` on
  the wire and stored as jsonb; the canonical **runtime** representation is `ExpectedFinding[]`
  (Contracts §1, DECIDED 2026-07-11) — the modal's Expected-output editor, manual authoring, and
  scoring all consume that array shape, and legacy single-union rows are normalized to it at read
  time. This is a scoring/DTO-layer decision, not a wire-schema change.
- **Owner generalization:** the repository's hardcoded `eq(ownerKind, 'agent')` filters must
  become owner-parameterized so `'skill'` works; `agentsRepo.getById` guard is paralleled by a
  `skillsRepo` workspace guard for the skill routes (an implementation-plan concern, named here).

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
- **Single-case run** (modal Run case / per-case Run) — `[new: 1 LLM call for that one case]`;
  same measured cost, recorded on that case's row (AC-29/30).
- **Skill-set run** — `[new: 1 LLM call per case]` — the review engine with the skill applied
  (AC-32); scoring stays `[new: 0 LLM calls]`.
- **Eval Dashboard / agent-detail reads** — `[reused: scaffolded EvalDashboard + EvalTrendPoint
  contracts]`, `[deterministic: aggregated from persisted eval_run_batches/eval_runs rows]`,
  `[new: 0 LLM calls]` (AC-38).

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

**2026-07-11 — Clarification resolution round (feature owner).** All **five**
`[NEEDS CLARIFICATION]` items opened in the revision below were resolved by the feature owner and
folded into the sections above; the `[NEEDS CLARIFICATION]` section is now removed (empty). The
decisions:
1. **`expected_output` shape → the design's finding-array is canonical.** `expected_output` is now
   an **`ExpectedFinding[]`** (`file`, `start_line`, optional `end_line`/`severity`/`category`/
   `title`); `[]` = "expect zero findings in scope" (former `must_not_flag`), a non-empty array
   passes iff **every** entry is matched (a case can now assert **multiple** must-find regions).
   The old single-region `EvalExpectation` union is retired. Scoring ACs **AC-11..AC-16a**
   rewritten; the underlying `match()` rule (file-equal + line-range overlap) is unchanged. Also
   touched: AC-1/AC-2/AC-5, US-2, Goals, the create-flow diagram, EC-3..EC-6, EC-14, Contracts
   §1/§3/§6. **Old-case migration decided:** the new shape applies going forward; the 5 seeded
   demo cases are **regenerated** to the array shape by the updated (idempotent) seed script, and
   any already-persisted old-union rows (seeded or user-promoted) are **normalized at read time**
   by a pure deterministic shim (`must_find` → single-entry array; `must_not_flag` → `[]`) — **no
   destructive data migration**. Flagged for the plan: the `ExpectedFinding[]` change must land in
   the single Zod source + **both vendored copies** and in `helpers`/`scoring`/`scoring.test`/`seed`.
2. **Edit scope confirmed.** `EvalCaseModal` edits only `name` / `expected_output` / notes; the
   frozen `input_diff`/files/PR-meta stay immutable (replace input = delete + create). Stated as
   decided (AC-25/26; Non-goals); the "confirm" framing dropped.
3. **Run-history comparability on edit → left as-is.** Editing a case's `expected_output` does
   **not** flag, reset, or specially treat prior `eval_runs`; a pre-edit vs post-edit comparison
   is accepted as "apples vs oranges" with no mitigation (EC-13, AC-27).
4. **"Promote v7" / system-prompt diff → firm Non-goal.** Deferred out of scope (not tentative);
   the Compare-runs modal shows per-metric deltas + cost only, no prompt diff, no Promote action.
5. **`/eval` routes → workspace-level.** `client/src/app/eval/page.tsx` and
   `client/src/app/eval/[agentId]/page.tsx` are workspace-level routes (not repo-scoped under
   `/skills-lab/eval`), matching the design and agents/skills being workspace-level entities
   (AC-36; Design & workflows).

**2026-07-11 — Revision after design review (Олександр Юдаєв, 2026-07-09).** SPEC-03 shipped
and was reviewed; the delivered UI/API drifted from the intended design because the design was
not persisted anywhere. Status reset `approved → draft`. What changed vs. the original approved
version:
- **Two Non-goals reversed/narrowed.** (1) "Immutable case" is **narrowed**: only the case's
  **input** (diff/files/PR-meta) stays frozen; **name/`expected_output`/notes are now editable**
  via a new `PUT` endpoint (Goals; AC-25..27; Contracts §6). (2) "Skill-owned eval sets" is
  **reversed** to a Goal: `SkillEditor` gets an Evals tab and the eval module gains skill-scoped
  endpoints (AC-31..33, AC-35; the repository's hardcoded `owner_kind='agent'` must generalize).
- **New user stories** US-11..US-16 (edit, manual create, single-case run, skill set, dashboard,
  agent detail).
- **New acceptance criteria** AC-25..AC-38 (numbering **continued**, not renumbered, to preserve
  the shipped code's traceability comments); **AC-21 and AC-22 amended** (FindingCard now opens
  the `EvalCaseModal` instead of creating directly; the Evals tab moves history/compare out to
  the detail route and gains per-case Run/Edit/Delete + "New eval case").
- **New surfaces** documented against saved screenshots in `specs/design/eval-pipeline/`:
  `EvalCaseModal`, reworked Agent Editor Evals tab, `/eval` dashboard, `/eval/[agentId]` detail +
  Compare-runs modal, `SkillEditor` Evals tab.
- **New contracts** noted (Contracts §6): one new `EvalCaseEditInput`; the rest
  (`EvalCaseInput`, `EvalRunResult`, `EvalDashboard`, `EvalTrendPoint`) already exist and are now
  consumed. New endpoints: `PUT` edit, manual `POST` create, single-case run, the skill-scoped
  mirror, and dashboard reads.
- **Five open questions** were recorded under `[NEEDS CLARIFICATION]` rather than guessed — chiefly
  the exact `expected_output` representation and the "Promote v7" scope. **All five were resolved
  in the 2026-07-11 clarification-resolution round (entry above); the section is now removed.**

**2026-07-07 — Original authoring.** The following were open questions during authoring and are
now resolved (confirmed by the feature owner); the resolutions are folded into the sections
above:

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
