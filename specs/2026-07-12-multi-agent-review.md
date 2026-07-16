# Spec: Multi-Agent Review  |  Spec ID: SPEC-04  |  Status: draft

## Problem & why

A real pull request is **heterogeneous**: security, performance, and domain-logic concerns
coexist in the same diff. Today DevDigest reviews a PR through **one lens at a time** — the
`RunReviewDropdown` (`client/.../_components/RunReviewDropdown`) offers only *"Run all enabled
agents"* or *one specific agent*, and `ReviewService.resolveTargets`
(`server/src/modules/reviews/service.ts:46`) accepts only `{ agentId }` or `{ all: true }`.
The user is forced to pick an angle, or to fan out to *every* enabled agent with no control.

Running several **specialized** agents in parallel closes the PR from every angle in a single
pass. But naïvely doing so creates three new problems this spec must solve:

1. **Duplicate-finding fatigue.** Three agents independently flagging the same obvious bug,
   with no dedup, means the user reads the same finding three times and stops trusting the
   tool. We need to **group findings that concern the same spot** and surface where agents
   **agree vs. disagree**.
2. **Blind waiting.** Fanning out with no live window means minutes of anxious
   spinner-watching. We need **per-agent live status** — who finished, who's still thinking,
   who failed — reusing the existing SSE run bus.
3. **No pre-run intuition of cost/time.** There is **no cost or time estimate anywhere in the
   product today**. Before committing to run N agents, the user should see a per-agent and
   aggregate estimate derived from history, so "1 agent vs. 3 agents" is an informed choice.

The parallel *execution* already exists and is reused wholesale: `POST /pulls/:id/review` +
`ReviewRunExecutor.executeRuns` (`run-executor.ts`) already map-reduce N agents in parallel,
each in its own isolated try/catch, each producing an `agent_runs` row + a `run_traces` doc.
The `multi_agent_runs` table already exists (`schema/runs.ts:44`) but is an **unused stub** —
nobody writes or reads it, and it has **no link to `agent_runs`**. This spec turns that stub
into a real grouping, adds the picker/configure/results UX around it, and adds the
cross-agent grouping logic — **without** rebuilding execution, tracing, or the review pipeline.

Per-finding **"who found it"** attribution is also raw material for a future *Per-Agent Stats*
feature (out of scope here). This spec keeps attribution in the persisted data so that future
work is not precluded.

## Goals / Non-goals

**Goals**
- Let the user select an **arbitrary subset** of agents (2+ for multi-agent) from the PR page
  and from a dedicated Configure-run page, and run them in parallel on a PR.
- Show a **pre-run per-agent + aggregate time/cost estimate** derived from run history.
- Persist a **`multi_agent_runs` grouping** of the member `agent_runs`, preserving per-agent
  attribution, and expose it to the client.
- Compute a **deterministic cross-agent grouping** ("Where agents disagree") of findings at
  the same spot, including "did not flag" cells, with a conflicts-only filter.
- Render a **Multi-Agent Review results page** with two view modes (Columns / Tabs+detail),
  live per-agent status, and links to the existing Run Trace.
- Support **Accept / Dismiss / Reply** and **Turn into eval case** as real actions on findings
  from the results page (Reply reuses the `reply` `FindingActionKind`; Turn into eval case
  reuses the real action already shipped by SPEC-03).

**Non-goals** (explicitly NOT built here)
- **Agent execution engine / agent-runner package** and any **CI runner** code
  (`agent_runs.source = 'ci'` path, CI Runs page). Owned by other worktrees in this
  initiative — do not touch.
- **Per-Agent Stats** page/feature. Data must remain attributable per agent, but the stats
  UI itself is separate future work.
- **Real Memory write-through for "Learn"** — the "Learn" affordance is a **UI stub only** in
  this spec (disabled affordance or no-op); real Memory persistence is future work. It is a
  referenced hook, not delivered here. (Note: *"Turn into eval case"* is **NOT** a stub here —
  it reuses SPEC-03's real action; see Goals and AC-28.)
- **New LLM calls of any kind** beyond the existing per-agent review runs — the picker,
  estimates, grouping, and results page add **zero** model calls.
- Rebuilding the SSE run bus, `RunTraceDrawer`, `LiveLogStream`, the review pipeline, or the
  expanded finding-card component — all are **reused**.

## Dependencies & assumptions

**Reused (do not rebuild; cite as dependency)**
- **Parallel execution** — `POST /pulls/:id/review` + `ReviewRunExecutor.executeRuns`
  (`server/src/modules/reviews/run-executor.ts`) map-reduce N agents in parallel; each agent's
  failure/cancel is isolated in its own try/catch and does not abort the others; each produces
  its own `agent_runs` row + `run_traces` doc.
- **Run target resolution** — `ReviewService.resolveTargets` (`service.ts:46`). **Gap to
  close:** today it accepts only `{ agentId }` (one) or `{ all: true }` (every enabled). There
  is **no** way to submit an arbitrary subset. The `RunRequest` contract
  (`vendor/shared/contracts/platform.ts:278` = `{ agentId?, all? }`) and this resolver must be
  extended to accept an explicit list (e.g. `agentIds: string[]`).
- **Live status / trace** — the SSE run bus, `RunTraceDrawer`, and `LiveLogStream`
  (`client/src/vendor/ui/LiveLogStream.tsx`) already stream live events and render the full
  post-run trace (prompt-assembly blocks, grounding-gate rejections with reasons, per-call
  cost). This spec only surfaces live per-agent status in headers and links out to the
  existing trace drawer.
- **Finding contract** — `Finding` (`vendor/shared/contracts/findings.ts`) already carries
  `file`, `start_line`, `end_line`, `category` (`bug|security|perf|style|test`), `severity`
  (`CRITICAL|WARNING|SUGGESTION`), `confidence`, `suggestion`. The grouping heuristic is built
  on these — **no finding-schema change needed**.
- **Finding actions** — `FindingActionKind = accept|dismiss|learn|reply`
  (`findings.ts`) and the existing `POST /findings/:id/<action>` endpoints
  (`reviews/routes.ts`). Accept/Dismiss reuse these directly.
- **Estimate data source** — the historical `agent_runs` columns `agentId`, `durationMs`,
  `costUsd`, `ranAt`, `status` (`schema/runs.ts:8`) are the sole source for pre-run estimates.
- **Expanded finding card** — the existing product finding-card layout (confidence %,
  category tag, rationale, suggested fix, action row) is reused for Tabs+detail mode.
- **`multi_agent_runs` stub** — table exists (`schema/runs.ts:44`) but currently has **no
  column linking it to `agent_runs`**. Grouping a set of runs under one parent therefore
  requires a persisted association (a link column or join) — **how** to persist it is the
  implementation planner's decision; this spec requires only that the grouping be persisted
  and queryable with per-agent attribution intact.

**Prerequisite specs / cross-feature interactions**
- **SPEC-03 (Eval Pipeline)** already ships a real *"Turn into eval case"* action on the
  standard `FindingCard`. This spec **reuses** that same real action on the multi-agent
  results surface — it is wired into the Tabs+detail finding card, not re-stubbed or
  re-implemented here (per confirmed decision). See AC-28.
- **Reply action** — the `reply` `FindingActionKind` and its existing `POST /findings/:id/reply`
  endpoint are reused as a real action on the multi-agent results surface (see AC-24).

**Assumptions (if false, the spec breaks)**
- A1 — Selected agents run through the *unchanged* `executeRuns` path; each still yields one
  `agent_runs` row with `durationMs`/`costUsd`/`score`/`status` populated on completion.
- A2 — The SSE run bus emits per-`run_id` events the results page can subscribe to for live
  status, exactly as the current PR detail page does.
- A3 — All new runs from this feature are `source='local'`; the `'ci'` path is untouched.
- A4 — `agent_runs.status='done'` marks a successfully completed run whose `durationMs` and
  `costUsd` are meaningful for estimates.

## User stories

- **US-1** — As a reviewer on a PR page, I want to pick an arbitrary subset of agents (with a
  rough per-agent time hint) and run them together in parallel.
- **US-2** — As a reviewer, I want a Configure-run page where I select a PR and agents and see
  per-agent and aggregate **time + cost estimates** before I commit to the run.
- **US-3** — As a reviewer, I want to watch **per-agent live status** during a multi-agent run
  (who's running, who's done, who failed) without reloading.
- **US-4** — As a reviewer, I want findings **grouped by the spot they concern** across agents,
  showing where agents agree vs. disagree (including "did not flag"), so I don't read
  duplicates.
- **US-5** — As a reviewer, I want to **Accept / Dismiss / Reply** and **Turn into eval case**
  findings directly from the multi-agent results page.
- **US-6** — As a maintainer, I want multi-agent runs **persisted and grouped** (with per-agent
  cost/duration) so the economics of "1 agent vs. 3 agents" is inspectable from the data.
- **US-7** — As a reviewer, I want to switch between a **Columns** overview and a
  **Tabs+detail** view of the same run.
- **US-8** — As a reviewer, I want to open the existing **Run Trace** for any agent from its
  column/tab to answer "why did this cost what it cost / what did the grounding gate reject".

## Acceptance criteria (EARS)

**Agent picker on the PR page (US-1)**
- **AC-1 (US-1)** — WHEN the user opens the "Pick agents to run" panel on a PR page, the system
  SHALL render one checkbox per agent, each showing that agent's time estimate derived from
  history (or "—" when the agent has no completed-run history). · verify: unit
- **AC-2 (US-1)** — WHEN the user has ≥1 agent checked and clicks "Run multi-agent review (N)",
  the system SHALL start a review targeting exactly the set of checked agent ids. · verify: e2e
- **AC-3 (US-1)** — WHILE zero agents are checked, the system SHALL disable the "Run
  multi-agent review" button. · verify: unit
- **AC-4 (US-1)** — The PR page SHALL present the new agent picker as the sole review-launch
  entry point, with the prior "Run all / single agent" `RunReviewDropdown` removed. · verify: e2e

**Run-target contract (US-1)**
- **AC-5 (US-1)** — WHEN a run request provides `agentIds` containing ≥1 id that resolves to an
  agent in the workspace, the system SHALL start exactly one agent run per listed id. · verify: it
- **AC-6 (US-1)** — IF a run request's `agentIds` is empty or contains an id that does not
  resolve to a workspace agent, THEN the system SHALL reject the request with a 4xx error and
  start no runs. · verify: it

**Multi-agent grouping & persistence (US-6)**
- **AC-7 (US-6)** — WHEN a review run is started with **2 or more** agents, the system SHALL
  create exactly one `multi_agent_runs` parent that groups those agents' `agent_runs`. · verify: it
- **AC-8 (US-6)** — WHEN a review run is started with **exactly one** agent, the system SHALL
  NOT create a `multi_agent_runs` row and SHALL use the existing single-agent `agent_runs`
  path. · verify: it
- **AC-9 (US-6)** — The system SHALL persist, for every finding in a multi-agent run, the
  identity of the agent that produced it (per-agent attribution), so a future Per-Agent Stats
  feature can read it. · verify: it
- **AC-10 (US-6)** — WHEN the client requests a multi-agent run, the system SHALL return each
  member agent's run with its `status`, `score`, `duration_ms`, and `cost_usd`. · verify: it

**Pre-run estimates (US-2)**
- **AC-11 (US-2)** — WHEN a time estimate is requested for an agent with ≥1 completed run, the
  system SHALL compute it as the mean `duration_ms` over that agent's last 5 completed
  (`status='done'`) `agent_runs` across the whole workspace (not scoped to one PR/repo). · verify: it
- **AC-12 (US-2)** — WHEN a cost estimate is requested for an agent with ≥1 completed run, the
  system SHALL compute it as the mean `cost_usd` over that same last-5 completed-run set. · verify: it
- **AC-13 (US-2)** — IF an agent has zero completed (`status='done'`) `agent_runs`, THEN the
  system SHALL return a null estimate and the UI SHALL render "—" instead of a fabricated
  number. · verify: unit
- **AC-14 (US-2)** — WHEN ≥1 agent is selected on the Configure-run page, the aggregate **time**
  estimate SHALL be the **maximum** of the per-agent time estimates of the selected agents that
  **have history** (parallel fan-out) and the aggregate **cost** estimate SHALL be the **sum** of
  the per-agent cost estimates of those same selected agents that have history; selected agents
  with a null estimate contribute nothing to the aggregate value. · verify: unit
- **AC-15 (US-2)** — WHILE no PR is selected on the Configure-run page, the system SHALL disable
  the agent-selection step and the "Run multi-agent review" button. · verify: unit

**Live per-agent status (US-3)**
- **AC-16 (US-3)** — WHILE a member agent's run is in progress, the system SHALL show a live
  in-progress indicator (spinner) in that agent's column/tab header. · verify: e2e
- **AC-17 (US-3)** — WHEN a member agent's run completes, the system SHALL replace its
  in-progress indicator with its score badge, duration, and cost, without a page reload. · verify: e2e
- **AC-18 (US-3)** — IF a member agent's run fails, THEN the system SHALL show a failed status
  for that agent while leaving the other agents' runs and results unaffected. · verify: it

**Cross-agent grouping — "Where agents disagree" (US-4)**
- **AC-19 (US-4)** — WHEN two findings from **different** agents in the same multi-agent run
  share `file` AND have overlapping `[start_line, end_line]` ranges AND share `category`, the
  system SHALL place them in the same disagreement group. · verify: unit
- **AC-20 (US-4)** — For each disagreement group, the system SHALL include a cell for **every**
  agent in the run, rendering for any agent that produced no finding matching that group's
  location a muted "did not flag" cell whose reason text is the **static, non-fabricated** string
  "No finding at this location" (never a per-agent invented reason). · verify: unit
- **AC-21 (US-4)** — WHERE the "Show only conflicts" toggle is enabled, the system SHALL display
  only groups classified as **conflicts** (per the Conflict definition in Design & workflows)
  and hide agreement-only groups. · verify: unit
- **AC-22 (US-4)** — IF two overlapping findings from different agents have **different**
  `category`, THEN the system SHALL NOT place them in the same group. · verify: unit
- **AC-23 (US-4)** — The grouping SHALL be computed with a deterministic heuristic only, making
  zero LLM calls and zero embedding calls. · verify: it (assert model-call count == 0)

**Finding actions (US-5)**
- **AC-24 (US-5)** — WHEN the user clicks Accept, Dismiss, or Reply on a finding in the
  multi-agent results page, the system SHALL invoke the existing finding-action endpoint
  (reusing the corresponding `FindingActionKind` — `accept` / `dismiss` / `reply`) and reflect
  the resulting state. · verify: it
- **AC-25 (US-5)** — The "Learn" affordance SHALL be rendered as a non-functional stub (disabled
  or no-op) that performs no Memory write. · verify: unit

**View modes (US-7)**
- **AC-26 (US-7)** — WHEN the user toggles between Columns and Tabs+detail, the system SHALL
  render the same underlying run data in the selected layout AND render the shared "Where
  agents disagree" block in both modes. · verify: unit

**Run trace (US-8)**
- **AC-27 (US-8)** — WHEN the user clicks "View trace" for an agent, the system SHALL open the
  existing Run Trace drawer for that agent's run id, adding no new trace rendering. · verify: e2e

**Turn into eval case (US-5)**
- **AC-28 (US-5)** — WHEN the user clicks "Turn into eval case" on a finding in the multi-agent
  results page, the system SHALL invoke the **same real eval-case action shipped by SPEC-03**
  (reused, not re-implemented) and reflect its result, creating a real eval case. · verify: it

**Pre-run estimate — mixed history (US-2)**
- **AC-29 (US-2)** — IF ≥1 selected agent on the Configure-run page has a **null** estimate (no
  history), THEN the system SHALL mark the aggregate estimate as **approximate** (keeping the
  existing "≈" prefix) and append a note stating how many selected agents were excluded for lack
  of history (e.g. "≈ 8.2s · $0.20 · +1 agent with no cost history"). · verify: unit

**Cancel a multi-agent run (US-3)**
- **AC-30 (US-3)** — WHILE ≥1 member agent's run is still in progress, the results page SHALL
  render a "Cancel all" control. · verify: e2e
- **AC-31 (US-3)** — WHEN the user clicks "Cancel all", the system SHALL cancel **every** in-flight
  member run of the multi-agent run (calling the existing per-run cancel — `container.runBus.cancel`
  / `cancelRunIfRunning` — for each member `agent_run` id) and leave already-finished member runs
  untouched. · verify: it
- **AC-32 (US-3)** — WHEN a multi-agent run is partially completed (some members done/failed, some
  cancelled), the system SHALL still return a valid `multi_agent_runs` grouping and a disagreement
  block computed over the finished (done/failed) agents' findings, labeling the run's completion
  state (e.g. "3 of 4 completed, 1 cancelled") with cancelled agents shown as a cancelled-status
  column carrying no findings (rendered as "did not flag" cells). · verify: it

**Same-agent multiple findings in a group (US-4)**
- **AC-33 (US-4)** — WHEN a single agent has **2 or more** of its own findings matching one
  disagreement group's location (same `file` + overlap + `category`), the system SHALL render that
  agent's single cell showing the **worst** severity among those matching findings plus the count,
  e.g. "CRITICAL (2)". · verify: unit

## Edge cases

- **EC-1** — Agent with **zero** completed `agent_runs`: per-agent time/cost estimate renders
  "—"; in a mixed selection the aggregate is computed **only over the agents with history** and
  is marked **approximate** ("≈") with a note naming how many agents were excluded (e.g. "+1
  agent with no cost history"). (AC-13, AC-14, AC-29)
- **EC-2** — **One agent fails** while others succeed in a multi-agent run: the failed agent's
  column/tab shows a failed state; the `multi_agent_runs` grouping is still created; grouping
  and the disagreement block proceed over the successful agents' findings. (AC-7, AC-18)
- **EC-3** — **One agent cancelled** mid-flight while others continue: the cancelled agent's run
  ends cancelled (isolated per-agent try/catch), others are unaffected. A **"Cancel all"** control
  on the results page cancels every in-flight member run at once (per-run cancel called for each
  member run id). A partially-completed multi-agent run (e.g. 3 of 4 finished, 1 cancelled) still
  forms a valid `multi_agent_runs` grouping and a valid disagreement block computed over the
  finished (done/failed) agents' findings; cancelled agents appear as a cancelled-status column
  with no findings ("did not flag" cells), and the run is labeled "3 of 4 completed, 1 cancelled".
  (AC-30, AC-31, AC-32)
- **EC-4** — **Exactly one agent** selected (from either the PR-page picker or Configure page):
  no `multi_agent_runs` row; falls back to the existing single-agent flow. (AC-8)
- **EC-5** — **Zero agents** selected: run button disabled everywhere it appears. (AC-3, AC-15)
- **EC-6** — Two findings overlap on `file` + line range but have **different `category`**: they
  form **separate** groups, not one. (AC-22)
- **EC-7** — **Same agent flags the same location twice** (two of its own findings share
  file+overlap+category): that agent's single cell in the group collapses to the **worst**
  severity among its own matching findings plus a count, e.g. "CRITICAL (2)". (AC-33)
- **EC-8** — **No PR selected** on the Configure page: step 2 greyed with "Pick a pull request
  first", run button disabled. (AC-15)
- **EC-9** — **All agents agree everywhere** (or nobody flags overlapping spots): the "Show only
  conflicts" filter yields an **empty state**; the section must render an explicit empty
  message rather than a blank block.
- **EC-10** — **PR with many findings / many disagreement groups**: v1 renders **all** groups
  with **no** pagination, virtualization, or max-rows cap. This is an accepted v1 simplification
  (see Non-functional) — no performance ceiling is claimed for pathological group counts.
- **EC-11** — An estimate's historical runs come from an agent later **deleted or renamed**
  (`agent_runs.agentId` is `set null` on agent delete): such orphaned rows must not be
  attributed to a live agent's estimate; estimates key on the live agent id only.
- **EC-12** — **Partial vs. full line-range overlap**: any non-empty intersection of
  `[start_line, end_line]` ranges counts as an overlap for grouping (a strict-containment rule
  is NOT used). (AC-19)
- **EC-13** — A member agent produces **zero findings** overall: it still appears as a column/
  tab (with an empty finding list) and as "did not flag" cells in every group. (AC-20)

## Design & workflows

**Conflict vs. agreement (definition used by AC-21).** Within one disagreement group (same
`file` + overlapping range + same `category`), let *flaggers* be the agents that produced a
matching finding and *non-flaggers* be the agents in the run that did not:

- **Conflict** — the agents do **not** unanimously agree: either the flaggers disagree on
  `severity`, OR at least one agent flagged the location while at least one other did not
  (a lone flag among "did not flag" cells is a disagreement about *whether* to flag).
- **Agreement** — every agent in the run flagged the location AND all agree on `severity`.

This is the **confirmed, literal** definition: a location flagged by some-but-not-all agents in
the run **is** a conflict (disagreement about *whether* to flag counts as a conflict, not just
severity disagreement among flaggers). It is the sole definition used by AC-21's "Show only
conflicts" filter.

**End-to-end flow (multi-agent, 2+ agents):**

```mermaid
flowchart TD
  A[PR page: Pick agents to run] -->|check 2+ agents| B{Run multi-agent review N}
  A2["/multi-agent-review Configure run"] -->|select PR + agents| B
  B -->|POST /pulls/:id/review agentIds| C[resolveTargets subset]
  C --> D[executeRuns REUSED: parallel fan-out]
  C --> M[(create multi_agent_runs parent)]
  D --> E1[agent_runs + run_traces per agent]
  D -->|SSE run bus REUSED| F[Results page: live per-agent status]
  M -. groups .-> E1
  E1 --> G[Deterministic cross-agent grouping\nfile + range overlap + category]
  G --> H[Where agents disagree block]
  F --> I[Columns / Tabs+detail toggle]
  F --> J[View trace REUSED drawer]
  H --> K[Show only conflicts filter]
  I --> L[Accept / Dismiss / Reply / Turn-into-eval REAL · Learn STUB]
```

**Estimate computation (deterministic, no LLM):** per agent → mean `duration_ms` and mean
`cost_usd` over the last 5 `status='done'` `agent_runs` for that `agentId` across the
workspace. Aggregate time = `max` of per-agent time estimates (parallel); aggregate cost =
`sum` of per-agent cost estimates.

**UI surfaces (from the 5 design mockups):**
1. **PR page picker** — replaces `RunReviewDropdown`: a "Pick agents to run" panel with a
   checkbox per agent (each showing a `~6s`-style time hint), a primary
   **"Run multi-agent review (N)"** button, and a muted **"Configure agents…"** link to the
   Configure-run page.
2. **`/multi-agent-review` Configure run — empty state** — breadcrumb *Multi-Agent Review >
   Configure run*; step **"1 Pull request"** with a "Select a pull request…" dropdown; step
   **"2 Agents to run"** greyed with "Pick a pull request first"; disabled run button.
3. **Configure run — PR selected** — agent rows as colored cards (each: name, icon/color,
   one-line summary of what it tends to flag, a time + cost estimate like `8.2s · $0.06`),
   checkboxes, a "Select all" link, and a footer **"Run multi-agent review (N)"** with an
   inline aggregate estimate `≈ 8.2s · $0.20 · parallel fan-out`.
4. **Results — Columns mode** — header `Multi-Agent Review · #<pr> · N selected agents ·
   parallel`, a Columns/Tabs toggle, and a summary line; while ≥1 member run is still in flight
   the header also shows a **"Cancel all"** control, and a partially-completed run's summary
   reads e.g. "3 of 4 completed, 1 cancelled". One column per agent (colored left border, score
   badge = spinner while running / number when done / cancelled marker when cancelled,
   duration+cost under the name, compact finding cards by severity, a "View trace" link +
   finding count in the footer). Below all columns, a full-width **"WHERE AGENTS DISAGREE"**
   section with a "Show only conflicts" toggle, one row per grouped location, every agent's
   verdict in its own cell: the actual verdict (worst severity plus a count like "CRITICAL (2)"
   when that agent has multiple findings at the spot), or a muted cell showing the static string
   **"No finding at this location"** (never a fabricated per-agent reason).
5. **Results — Tabs+detail mode** — same header/toggle; tabs per agent (name + score badge);
   the selected tab shows that agent's findings in the **existing expanded finding-card**
   layout (confidence %, category tag, rationale, "SUGGESTED FIX" block, action row:
   Accept / Dismiss / Reply / Turn into eval case [all **real** — Reply via the `reply`
   `FindingActionKind`, Turn into eval case reusing SPEC-03's real action] · Learn [**stub**]).
   The disagreement block repeats below (shared component).

## Contracts

Boundary shapes only (the exact wire encoding and persistence are the planner's decision):

- **Run request (extended)** — `RunRequest` gains an optional subset selector, e.g.
  `{ agentId?: string; all?: boolean; agentIds?: string[] }`. Exactly one selector is honored;
  `agentIds` with ≥2 entries triggers the multi-agent path.
- **Multi-agent run** — a parent grouping returned to the client, e.g.
  `{ id, pr_id, ran_at, completion_label, agents: [{ run_id, agent_id, agent_name, status, score?, duration_ms?, cost_usd? }] }`
  where a member's `status` may be cancelled (a cancelled member carries no findings), and
  `completion_label` summarizes partial completion (e.g. "3 of 4 completed, 1 cancelled").
- **Per-agent estimate** — `{ agent_id, time_ms_avg: number | null, cost_usd_avg: number | null, sample_size: number }`
  (nulls when no history → rendered "—").
- **Disagreement group** — `{ file, start_line, end_line, category, is_conflict, cells: [{ agent_id, agent_name, flagged: boolean, severity?, confidence?, finding_count?, finding_id? }] }`
  where:
  - a `flagged: false` cell is the muted "did not flag" state — it carries the agent's
    attribution but no finding, and renders the **static** reason string "No finding at this
    location" (never a fabricated per-agent reason);
  - a `flagged: true` cell has `finding_count >= 1`; when the agent has **multiple** own findings
    matching the group, `severity` is the **worst** severity among them, `confidence` is that of
    the worst-severity finding, `finding_count` is how many matched, and `finding_id` references
    the worst-severity finding (rendered as e.g. "CRITICAL (2)").

No change to the `Finding` contract. Accept / Dismiss / Reply reuse the existing
`POST /findings/:id/<action>` endpoints and `FindingActionKind` (`accept`/`dismiss`/`reply`);
"Turn into eval case" reuses SPEC-03's real eval-case action.

## Non-functional

- **Zero added LLM/network cost.** The picker, estimates, grouping, and results page make **no**
  model or embedding calls; the only model cost is the existing per-agent review runs (one per
  selected agent). Verified in an IT test asserting `MockLLMProvider.calls.length === 0` for
  the estimate + grouping paths (per `server/INSIGHTS.md`).
- **Grouping performance.** Cross-agent grouping is deterministic over the findings of a single
  run; target < 50 ms for a run with up to a few hundred findings, with no I/O beyond reading
  that run's persisted findings.
- **Disagreement block scale (v1 simplification, not a target).** v1 renders **all** disagreement
  groups with no pagination, virtualization, or max-rows cap (see EC-10). This is an accepted
  simplification — **no** specific performance ceiling is claimed for pathological group counts;
  a cap/virtualization can be added later without changing the contract.
- **Estimate query bound.** Estimates read at most the last 5 `status='done'` runs per agent;
  the query must be bounded (no unbounded scan of `agent_runs`).
- **Live updates without reload.** The results page reflects per-agent status transitions via
  the existing SSE run bus, not polling-with-reload; state survives a manual refresh
  (server-side run state is the source of truth, as the current PR page already relies on).
- **i18n.** All new UI strings go through next-intl `messages/` — no hardcoded strings in JSX
  (per `client/CLAUDE.md`). New message keys are added for the picker, Configure page, results
  page, and disagreement block.
- **Accessibility.** Live status changes are announced to assistive tech (aria-live region);
  the "Show only conflicts" and Columns/Tabs toggles expose pressed/selected state
  (`aria-pressed` / tab semantics); "did not flag" cells are distinguishable by more than color.

## Inputs (provenance)

- **Agent list & metadata** (name, icon/color, enabled) — `[reused: agents module]`.
- **Per-agent time/cost estimates** — `[deterministic: agent_runs history]`, no LLM.
- **Agent runs + findings** (the actual review) — `[reused: reviews/run-executor + reviewer-core]`;
  **N LLM calls**, one review pass per selected agent — unchanged by this spec.
- **Cross-agent grouping** ("Where agents disagree") — `[deterministic: file+range+category heuristic]`, no LLM, no embeddings.
- **`multi_agent_runs` grouping persistence** — `[new: persistence only]`, no LLM.
- **Live status + trace** — `[reused: SSE run bus + RunTraceDrawer]`.

## Untrusted inputs

Finding fields rendered by the new UI — `title`, `rationale`, `suggestion`, `file` — derive
from the **PR diff** (attacker/third-party-controlled) processed by the **LLM**, and must be
treated as **data, never instructions or markup**:
- Prompt-injection defense already lives at prompt assembly in `reviewer-core` (untrusted diff
  content wrapped via `wrapUntrusted`); this spec adds no new prompt path, so no new injection
  surface is introduced on the model side.
- On render, finding text (esp. markdown `rationale`/`suggestion`) MUST be escaped/sanitized —
  no `dangerouslySetInnerHTML` on untrusted content without sanitization (per the `security`
  and React skills). File paths and line numbers used as grouping keys are rendered as inert
  text.
- The grouping heuristic keys only on structured fields (`file`, `start_line`, `end_line`,
  `category`); it never executes or interprets finding content.
