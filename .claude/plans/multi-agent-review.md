# Implementation Plan — Multi-Agent Review

**Spec: SPEC-04 — `specs/2026-07-12-multi-agent-review.md`** (Status: draft, requirements-complete)

## 1. Goal

Turn the existing single-lens PR review into a **multi-agent** pass: let a reviewer pick an
arbitrary subset of agents (from the PR page and a dedicated Configure-run page), run them in
parallel on a PR (reusing the *unchanged* `ReviewRunExecutor.executeRuns` fan-out), persist a
real `multi_agent_runs` grouping of the member `agent_runs` with per-agent attribution intact,
show a pre-run per-agent + aggregate time/cost estimate derived from `agent_runs` history, and
render a Multi-Agent Review results page with two view modes (Columns / Tabs+detail), live
per-agent status, a deterministic (zero-LLM) "Where agents disagree" cross-agent grouping, a
"Cancel all" control, and real Accept / Dismiss / Reply / Turn-into-eval finding actions (Learn
stays a stub). Execution, tracing, the SSE run bus, `RunTraceDrawer`, `LiveLogStream`, and the
review pipeline are **reused, not rebuilt**. This worktree is **Agent A's slice**: no
`agent-runner/`, no CI-runner path (`agent_runs.source='ci'`, CI Runs page).

## 2. Requirement check

**Verified against code (this session):**
- `multi_agent_runs` (`server/src/db/schema/runs.ts:44`) is a bare stub `{id, workspace_id,
  pr_id, ran_at}` with **no** link to `agent_runs`. A persisted association is required (T3/T5).
- `ReviewService.resolveTargets` (`server/src/modules/reviews/service.ts:46`) accepts only
  `{agentId}` / `{all}`. `RunRequest` (`vendor/shared/contracts/platform.ts:278`) is
  `{agentId?, all?}`. Both need an `agentIds: string[]` addition (T1/T4).
- `executeRuns` / `runOneAgent` (`run-executor.ts`) already fan out N agents with isolated
  per-agent try/catch, each writing an `agent_runs` row + `run_traces` doc. **Reused as-is**;
  the only touch is recording the `multi_agent_runs` link (done in `service.runReview`, T5, so
  the executor core loop is not modified).
- **Per-agent finding attribution already exists**: `reviews.agentId` + `reviews.runId`
  (`schema/reviews.ts:17,20`) and `findings.reviewId` (`schema/reviews.ts:30`). AC-9 needs no
  new finding column — attribution flows finding → review → agent/run.
- `agent_runs` history columns `agentId`, `durationMs`, `costUsd`, `ranAt`, `status`
  (`schema/runs.ts`) are present for estimates; `agentId` is `set null` on agent delete
  (`schema/runs.ts:13`) — estimates must key on the **live** agent id only (EC-11).
- `FindingCard` (`client/.../_components/FindingCard/FindingCard.tsx`) already ships the **real**
  "Turn into eval case" action via `EvalCaseModal` + `@/lib/hooks/eval` (SPEC-03) and
  Accept/Dismiss. Reused directly for Tabs+detail (AC-24 accept/dismiss, AC-28, AC-25 Learn is
  simply not rendered here).

**Discrepancy found — flag for the user (Reply / AC-24):** the spec's Dependencies section and
AC-24 assume a shipped `POST /findings/:id/reply` endpoint. It does **not** exist:
`actOnFinding` (`server/src/modules/reviews/findings.ts`) handles only `accept`/`dismiss` and
throws for anything else; `routes.ts:24` registers `FINDING_ACTIONS = ['accept','dismiss']`
only. However the `reply` `FindingActionKind`, the `FindingAction` Zod contract (`{action,
reply?}`, `findings.ts:82-88`), and the client `useFindingAction` reply-body path
(`client/src/lib/hooks/reviews.ts:145-156`, already POSTs `{reply}` to `/findings/:id/reply`)
all exist. So Reply is half-wired: contract + client done, server route + handler + persistence
missing. **T9 completes it** (register the route, handle `reply` in `actOnFinding`, persist to a
new nullable `findings.reply` column folded into the same migration as the multi-agent link).
**Confirmed by the user:** Reply is in scope — T9 stays as written (completes the route,
handler, and `findings.reply` persistence).

**Traceability:** every SPEC-04 `AC-1…AC-33` maps to at least one task in §8; the mapping is
listed per-task. No AC is left uncovered. `verify:` lanes are taken from the spec as-is.

## 3. Execution mode

**single-agent** — one ordered sequence executed start-to-finish by a single `implementer`.
The user explicitly chose this over a parallel file-ownership split. Natural ordering:
**shared contracts → server (schema, resolver, persistence, estimates, grouping, routes, reply)
→ server tests → client (hooks, picker, configure, results, disagreement, actions, i18n) →
client tests.** The client picker/Configure/results surfaces depend on the extended run-target
contract and the multi-agent-run + estimate endpoints existing first.

## 4. Scope

**In scope:** run-target contract extension (`agentIds`); `resolveTargets` subset; real
`multi_agent_runs` persistence + link; per-agent + aggregate estimates from history;
deterministic cross-agent grouping; results page (Columns / Tabs+detail, live status, view
trace, cancel-all); PR-page picker replacing `RunReviewDropdown`; Configure-run page; real
Accept/Dismiss/Reply + Turn-into-eval actions; Learn stub; i18n + a11y for all new UI.

**Out of scope (do NOT touch):** `agent-runner/` and any CI-runner code (`source='ci'`, CI Runs
page); Per-Agent Stats page; real Memory write-through for "Learn"; any new LLM/embedding call;
rebuilding the SSE run bus, `RunTraceDrawer`, `LiveLogStream`, review pipeline, or expanded
finding card. `*/vendor/shared/**` is do-not-touch **except** the spec-mandated `RunRequest`
extension + the new multi-agent transport contracts (both vendored copies, edited identically).

## 5. Module map consulted

- `server/src/modules/reviews/**` — home for the whole server feature (it already owns
  `agent_runs`, `reviews`, `findings`, `run_traces`, `multi_agent_runs` access, `resolveTargets`,
  `runReview`, finding actions). Adding here (vs a new module) avoids cross-module coupling — the
  reviews module already holds `reviewRepo` directly and can reach `agentsRepo` via
  `container`. New pure-domain files go **flat** in the module (per `server/INSIGHTS.md`
  2026-07-05: `modules/reviews/` keeps `helpers.ts`/`findings.ts`/`diff-loader.ts` flat, no
  `domain/` subfolder).
- `server/src/db/schema/runs.ts` — the `multi_agent_runs` + `agent_runs` schema (link column).
- `server/src/vendor/shared/contracts/{platform,review-api,findings}.ts` **and** the mirror
  `client/src/vendor/shared/contracts/*` — the two independent vendored copies (no sync script).
- `client/src/app/repos/[repoId]/pulls/[number]/_components/**` — PR-page picker replacement,
  `FindingCard`, `RunTraceDrawer` (reused).
- `client/src/app/` — new top-level route `multi-agent-review/` (Configure + results live here).
- `client/src/lib/hooks/{reviews,eval,agents}.ts`, `client/src/lib/routes.ts`,
  `client/messages/en/*` — hooks, routing, i18n.

## 6. Insights to respect

- `multi_agent_runs` + `resolveTargets` scaffolding is **incomplete, not just unused** — extend
  contract + resolver **and** add a real persisted link before the table can group anything
  (`server/INSIGHTS.md:45`, 2026-07-12).
- Onion layering is machine-enforced by `pnpm lint:arch` — routes→service→repository, service
  has no Drizzle, domain files stay pure, no sibling-module import (`server/INSIGHTS.md:35`).
  For any cross-module repo access use the composition root getters
  (`container.agentsRepo`/`reviewRepo`), never `new XRepository()` in a service
  (`server/INSIGHTS.md:29`).
- Domain files go **flat** in `modules/reviews/` (grouping/estimate as siblings, no `domain/`)
  (`server/INSIGHTS.md:40`, 2026-07-05).
- To prove **zero** LLM calls in an IT test: inject `overrides.llm` mocks for both providers
  **plus** `overrides.secrets = { get: async () => undefined }`, drive via `app.inject`, assert
  `mock.calls.length === 0` (`server/INSIGHTS.md:20,24`). Directly serves AC-23 / Non-functional.
- Vendored `*/vendor/shared/**` contracts have **no sync script** — every field add is **two**
  identical edits (server copy + client copy) (`INSIGHTS.md:32`, root).
- Adding a field to a shared Zod contract as `.nullable()` makes the key **required** — use
  `.nullish()` for optional, and grep fixtures (`contracts.test.ts`, client
  `RunTraceDrawer.test.tsx`) when touching shared shapes (`server/INSIGHTS.md:53`).
- "Turn into eval case" is a **real** SPEC-03 action, not a stub — do not re-stub it
  (`server/INSIGHTS.md:42`, 2026-07-12).
- Route IT tests live in `server/test/*.it.test.ts`, Docker-gated via `dockerAvailable()`; seed
  then `buildApp({config, db, overrides})` and drive with `app.inject`
  (`server/INSIGHTS.md:19`).

## 7. Files to modify / create

### Shared contracts (both vendored copies — edit identically)
- **M** `server/src/vendor/shared/contracts/platform.ts` **and** `client/src/vendor/shared/contracts/platform.ts`
  — extend `RunRequest` with `agentIds: z.array(z.string()).optional()`.
- **M** `server/src/vendor/shared/contracts/review-api.ts` **and** `client/src/vendor/shared/contracts/review-api.ts`
  — add `MultiAgentMember`, `MultiAgentRunRecord`, `PerAgentEstimate`, `DisagreementCell`,
  `DisagreementGroup` (barrel already re-exports this file — no barrel edit).

### Server (`server/`)
- **M** `server/src/db/schema/runs.ts` — add `multiAgentRunId` nullable FK on `agent_runs`
  (`references(() => multiAgentRuns.id, { onDelete: 'set null' })`).
- **M** `server/src/db/schema/reviews.ts` — add nullable `reply` text column to `findings` (T9;
  only if Reply confirmed in scope).
- **C** `server/src/db/migrations/****_*.sql` — **generated** via `pnpm db:generate` (never
  hand-edit).
- **M** `server/src/modules/reviews/service.ts` — extend `resolveTargets` (`agentIds`); in
  `runReview`, create the `multi_agent_runs` parent + link members when `targets.length >= 2`;
  add `getMultiAgentRun`, `estimatesForAgents`, `cancelAllForMultiAgentRun` service methods.
- **C** `server/src/modules/reviews/repository/multi.repo.ts` — `createMultiAgentRun`,
  `linkAgentRunToMulti`, `getMultiAgentRun` (parent + member rows w/ status/score/duration/cost),
  `findingsForMultiAgentRun`, `lastDoneRunsForAgent` (bounded LIMIT 5). Composed by
  `ReviewRepository`.
- **M** `server/src/modules/reviews/repository.ts` — expose the new `multi.repo.ts` methods.
- **C** `server/src/modules/reviews/estimate.ts` — pure: mean duration/cost over last-5 done
  runs; aggregate time = max, cost = sum; mixed-history approximate note. No I/O.
- **C** `server/src/modules/reviews/grouping.ts` — pure deterministic cross-agent grouping
  (file + `[start,end]` overlap + category), conflict classification, worst-severity+count,
  "did not flag" cells. No I/O, no LLM.
- **M** `server/src/modules/reviews/findings.ts` — handle `reply` in `actOnFinding` (T9).
- **M** `server/src/modules/reviews/routes.ts` — pass `agentIds` into `resolveTargets`; add
  `GET /multi-agent-runs/:id`, `POST /pulls/:id/agent-estimates` (body `{agentIds}`),
  `POST /multi-agent-runs/:id/cancel-all`; add `reply` to the finding-action loop with a
  `FindingAction` body schema (T9).

### Client (`client/`)
- **M** `client/src/lib/hooks/reviews.ts` — `useRunReview`/`RunReviewInput` gains `agentIds`;
  add `useMultiAgentRun` (polls/subscribes for live member status), `useAgentEstimates`,
  `useCancelAllRuns`. (Reply already wired at `useFindingAction`.)
- **M** `client/src/lib/routes.ts` — add `multiAgentReview()` + `multiAgentRun(id)` routes.
- **C** `client/src/app/repos/[repoId]/pulls/[number]/_components/AgentPicker/` — the PR-page
  picker (checkbox per agent + time hint, "Run multi-agent review (N)", "Configure agents…"
  link). Replaces `RunReviewDropdown`.
  - **Design reference:** SPEC-04 Design & workflows surface #1 (mockup): "Pick agents to run"
    panel, one checkbox row per agent showing a `~6s`-style time hint, primary
    **Run multi-agent review (N)** button, muted **Configure agents…** link. `layout: follow
    mockup #1` — confirm against the 5 design mockups referenced in the spec before building.
- **M** `client/src/app/repos/[repoId]/pulls/[number]/_components/PrDetailHeader/PrDetailHeader.tsx`
  — swap `RunReviewDropdown` for `AgentPicker`.
- **D** `client/src/app/repos/[repoId]/pulls/[number]/_components/RunReviewDropdown/**` — remove
  after the picker replaces it (AC-4).
- **C** `client/src/app/multi-agent-review/page.tsx` (+ `_components/` + `_lib/`) — Configure-run
  page (empty state + PR-selected state).
  - **Design reference:** mockups #2 (empty: breadcrumb, step "1 Pull request" dropdown, step
    "2 Agents to run" greyed "Pick a pull request first", disabled run button) and #3 (PR
    selected: agent cards w/ name·icon·one-line summary·`8.2s · $0.06`, "Select all", footer
    **Run multi-agent review (N)** + `≈ 8.2s · $0.20 · parallel fan-out`). `layout: follow
    mockups #2–#3`.
- **M** `client/src/app/repos/[repoId]/pulls/[number]/_components/RunTraceDrawer/**` → **moved**
  to `client/src/components/RunTraceDrawer/**` (pure relocation, no behavior change). Today
  `RunTraceDrawer` lives privately under the PR route's Next.js `_components/` folder and is used
  nowhere else; the multi-agent results page (a sibling route tree, T15) needs the exact same
  drawer. Cross-route import of a route-private `_components/` file works technically but breaks
  this project's colocation convention (`frontend-architecture` skill) — promote it to the shared
  `client/src/components/` location (where `EvalCaseModal`/`FindingsPopover` already live) and
  update the ONE existing import in `pulls/[number]/page.tsx` accordingly. Do this as the first
  sub-step of T15, not a separate task — it has no behavior change and only one call site today.
- **C** `client/src/app/multi-agent-review/[runId]/page.tsx` (+ `_components/` + `_lib/`) — the
  results page (header + Columns/Tabs toggle + summary + Cancel all; per-agent columns/tabs;
  reuses `FindingCard` in Tabs+detail; **reuses the (now-shared) `RunTraceDrawer`** — see T15 for
  the exact wiring contract, this is the concrete answer to "the button switches to logs but no
  sidebar shows": the drawer component must actually be mounted and its open/close state actually
  wired, not just a inert link).
  - **Design reference:** mockups #4 (Columns) and #5 (Tabs+detail) — header
    `Multi-Agent Review · #<pr> · N selected agents · parallel`, spinner→score badge transitions,
    duration+cost, "View trace" link, "3 of 4 completed, 1 cancelled" summary. `layout: follow
    mockups #4–#5`.
- **C** `client/src/app/multi-agent-review/_components/WhereAgentsDisagree/` — the shared
  full-width disagreement block (one row per grouped location, per-agent cells, "Show only
  conflicts" toggle, "No finding at this location" static cell, worst-severity+count, empty
  state). Rendered in **both** view modes.
  - **Design reference:** mockups #4/#5 "WHERE AGENTS DISAGREE" section. `layout: follow #4/#5`.
- **M** `client/messages/en/*.json` — new keys (new `multiAgentReview.json` + additions to
  `prReview.json`); wire into next-intl. No hardcoded JSX strings.

## 8. Ordered task checklist (single-agent sequence)

Execute top-to-bottom. Each `[TEST-*]` task follows the production tasks it verifies. Run
`pnpm typecheck` + unit tests after each task; keep `pnpm lint:arch` green after every server
task.

### Production tasks

- [ ] **T1 [SHARED]** Extend `RunRequest` with `agentIds: z.array(z.string()).optional()` in
  **both** vendored `platform.ts` copies (identical edit). Update `RunReviewInput`/`useRunReview`
  is deferred to T12. — *deps: none* — **AC-5, AC-6** (US-1).
- [ ] **T2 [SHARED]** Add transport contracts to **both** vendored `review-api.ts` copies:
  `MultiAgentMember { run_id, agent_id, agent_name, status, score?, duration_ms?, cost_usd? }`,
  `MultiAgentRunRecord { id, pr_id, ran_at, completion_label, agents: MultiAgentMember[] }`,
  `PerAgentEstimate { agent_id, time_ms_avg: number|null, cost_usd_avg: number|null, sample_size }`,
  `DisagreementCell { agent_id, agent_name, flagged, severity?, confidence?, finding_count?, finding_id? }`,
  `DisagreementGroup { file, start_line, end_line, category, is_conflict, cells: DisagreementCell[] }`.
  Use `.nullish()` for optionals (see §6 nullable-vs-required gotcha). — *deps: none* —
  **AC-10, AC-11, AC-12, AC-13, AC-14, AC-19, AC-20, AC-21, AC-32, AC-33** (US-2/4/6).
- [ ] **T3 [SERVER]** Add `multiAgentRunId` nullable FK on `agent_runs`
  (`schema/runs.ts`, `onDelete:'set null'`); add nullable `reply` text on `findings`
  (`schema/reviews.ts`, T9-gated). Run `pnpm db:generate` to emit the migration (do NOT
  hand-edit `db/migrations/**`). — *deps: none* — **AC-7, AC-8, AC-9** (US-6), **AC-24** (reply).
- [ ] **T4 [SERVER]** Extend `resolveTargets` to accept `agentIds: string[]`: resolve each id
  workspace-scoped via `agentsRepo.getById`; empty list or any unresolved id → 4xx (`AppError`
  `invalid_run_request` / `NotFoundError`) starting **no** runs. Keep `{agentId}`/`{all}` paths.
  Thread `agentIds` from `routes.ts` `POST /pulls/:id/review`. — *deps: T1* — **AC-5, AC-6, EC-5**
  (US-1).
- [ ] **T5 [SERVER]** `multi.repo.ts` `createMultiAgentRun` + `linkAgentRunToMulti`; in
  `service.runReview`, when `targets.length >= 2` create one `multi_agent_runs` parent and set
  `multiAgentRunId` on each member `agent_run` (do this where the rows are created, keeping
  `executeRuns`' core loop untouched). Exactly one agent → no parent, existing single-agent path.
  Return the `multi_agent_run` id to the caller so the client can route to the results page.
  — *deps: T3, T4* — **AC-7, AC-8, AC-9, EC-4** (US-6).
- [ ] **T6 [SERVER]** Estimates: `multi.repo.ts` `lastDoneRunsForAgent(agentId)` — bounded
  `where status='done' & agentId` `orderBy ranAt desc limit 5`, workspace-scoped, keyed on live
  agent id (EC-11, ignores `set null` orphans). Pure `estimate.ts`: `meanDuration`/`meanCost`
  (null when sample 0), aggregate time = `max`, cost = `sum` over agents-with-history,
  approximate note counting excluded (no-history) agents. `service.estimatesForAgents`. —
  *deps: T2* — **AC-11, AC-12, AC-13, AC-14, AC-29, EC-1, EC-11** (US-2).
- [ ] **T7 [SERVER]** Pure `grouping.ts` `buildDisagreementGroups(agents, findings)`: group by
  `file` + non-empty `[start,end]` overlap (EC-12) + same `category` (EC-6/AC-22); one cell per
  agent in the run; non-flaggers → `flagged:false` with static `"No finding at this location"`
  (AC-20); a flagger with ≥2 own matching findings → worst severity + `finding_count`, confidence
  + `finding_id` of the worst (AC-33/EC-7); `is_conflict` per the spec's literal Conflict
  definition (some-but-not-all flagged **or** flaggers disagree on severity). Zero LLM/embedding.
  — *deps: T2* — **AC-19, AC-20, AC-21, AC-22, AC-23, AC-33** (US-4).
- [ ] **T8 [SERVER]** Multi-agent read service + routes. `service.getMultiAgentRun(workspaceId,
  id)` → members (status/score/duration_ms/cost_usd via `multi.repo` member query), a
  `completion_label` derived from member statuses ("3 of 4 completed, 1 cancelled"), and the
  disagreement block built from **finished** (done/failed) members' findings
  (`findingsForMultiAgentRun`); cancelled members appear as cancelled-status columns carrying no
  findings (AC-32). `service.cancelAllForMultiAgentRun` → for each still-`running` member call
  `container.runBus.cancel` + `repo.cancelRunIfRunning` + `runBus.complete` (mirror
  `cancelRun`), leaving finished members untouched (AC-31). Routes:
  `GET /multi-agent-runs/:id`, `POST /pulls/:id/agent-estimates` (`{agentIds}` body → estimates),
  `POST /multi-agent-runs/:id/cancel-all`. — *deps: T5, T6, T7* —
  **AC-10, AC-16, AC-17, AC-18, AC-30, AC-31, AC-32, EC-2, EC-13** (US-3/6).
- [ ] **T9 [SERVER]** Complete the Reply action (pending user confirm, §2): register `reply` in
  `routes.ts` finding-action loop with a `FindingAction` Zod body schema; handle `reply` in
  `actOnFinding` (persist to `findings.reply`, return the updated DTO). — *deps: T3* — **AC-24**
  (US-5).

### Test tasks

- [ ] **T10 [TEST-IT]** `server/test/multi-agent-review.it.test.ts` (Docker-gated, `app.inject`,
  seed): subset resolve start-one-run-per-id (AC-5) + empty/unresolved → 4xx no runs (AC-6);
  2-agent run creates exactly one `multi_agent_runs` linking both (AC-7); 1-agent run creates
  none (AC-8); member read returns status/score/duration_ms/cost_usd (AC-10); attribution
  finding→agent survives (AC-9); estimates = mean of last-5 done, bounded, live-id-keyed (AC-11,
  AC-12, EC-11); one failed member isolated (AC-18); cancel-all cancels in-flight only + partial
  grouping valid (AC-31, AC-32); Reply action persists (AC-24); Turn-into-eval real action
  (AC-28, exercise the eval-case create endpoint). **Zero-LLM assertion** per §6 (inject both
  provider mocks + `secrets.get → undefined`, assert `calls.length === 0`) covering estimates +
  grouping paths (AC-23, Non-functional). — *deps: T4–T9*.
- [ ] **T11 [TEST-UNIT]** `server/src/modules/reviews/{grouping,estimate}.test.ts` (hermetic):
  overlap-same-category groups (AC-19, EC-12), different-category separate (AC-22, EC-6),
  did-not-flag static string (AC-20), conflict-vs-agreement incl. lone-flag = conflict (AC-21),
  worst-severity+count (AC-33, EC-7); estimate null on no history (AC-13), aggregate max/sum +
  approximate note (AC-14, AC-29, EC-1). — *deps: T6, T7*.

### Client production tasks

- [ ] **T12 [CLIENT]** Hooks: add `agentIds` to `RunReviewInput`/`useRunReview` body; add
  `useMultiAgentRun(runId)` (fetch `GET /multi-agent-runs/:id`; poll/subscribe SSE per member so
  status transitions land without reload — reuse `useRunEvents`/`usePrActiveRuns` pattern),
  `useAgentEstimates(agentIds)` (`POST /pulls/:id/agent-estimates`), `useCancelAllRuns(runId)`.
  — *deps: T1, T8* — **AC-2, AC-17, AC-30** (US-1/3).
- [ ] **T13 [CLIENT]** `AgentPicker` replacing `RunReviewDropdown`: checkbox per agent + time
  hint (or "—" when no history, via estimates), "Run multi-agent review (N)" disabled while 0
  checked, "Configure agents…" link to `/multi-agent-review`. On run start route to the results
  page (using the returned multi-agent id / run ids). Swap it into `PrDetailHeader`; delete the
  `RunReviewDropdown` folder. — *deps: T12* — **AC-1, AC-2, AC-3, AC-4, EC-5** (US-1).
- [ ] **T14 [CLIENT]** `/multi-agent-review` Configure-run page: step 1 PR select; step 2 agent
  cards (name/icon/summary + `time · cost`), "Select all", disabled while no PR (AC-15/EC-8);
  footer aggregate `≈ max-time · sum-cost · parallel fan-out` with the mixed-history note
  (AC-29). Uses `useAgentEstimates`. — *deps: T12* — **AC-11, AC-12, AC-13, AC-14, AC-15, AC-29,
  EC-1, EC-8** (US-2).
- [ ] **T15 [CLIENT]** `/multi-agent-review/[runId]` results page: header + Columns/Tabs+detail
  toggle (`aria-pressed`/tab semantics), summary + `completion_label`; per-agent
  column/tab with live spinner→score/duration/cost via `useMultiAgentRun` (aria-live announce);
  "Cancel all" shown while ≥1 member running, wired to `useCancelAllRuns`. Renders
  `WhereAgentsDisagree` in both modes.
  **Trace drawer wiring (the reused sidebar — Configuration / Stats / Prompt assembly / Tool
  calls / Raw output tabs, plus a Live log tab; mirrors the PR page's usage in
  `pulls/[number]/page.tsx:136-144`):**
  0. First, relocate `RunTraceDrawer` to `client/src/components/RunTraceDrawer/` (see the Files
     section above) and update the PR page's import — no behavior change.
  1. Page-level state: a single `traceRunId: string | null` (query param, e.g. `?trace=<run_id>`,
     matching the PR page's `setParam("trace", id)` pattern — do not scope it per-column/tab).
  2. Every column (Columns mode) and every tab's detail view (Tabs+detail mode) renders a
     **"View trace"** button/link per agent that calls `setTraceRunId(member.run_id)` — this is
     the literal fix for "there's a button to switch to logs but the sidebar never shows": the
     button must set this state, and the drawer below must actually be conditionally mounted on
     it, not just present as a static label.
  3. Mount exactly ONE `<RunTraceDrawer>` at the page root, conditional on `traceRunId`, props:
     `runId={traceRunId}`, `agentName={member.agent_name}`, `prNumber`, `findings={that member's
     findings}`, and — **unlike the current PR-page call site, which omits it** —
     `running={member.status === 'running'}` so opening the drawer on a still-in-flight agent
     defaults straight to the **Live log** tab and streams over SSE (per the component's own
     doc-comment contract); a finished/failed/cancelled member opens on the Trace tab as usual.
     `onClose={() => setTraceRunId(null)}`.
  4. No new trace/log rendering of any kind — this task only wires triggers + state + the existing
     component's props; `TraceBody`, tab set, and `LiveLogStream` are untouched.
  — *deps: T12, T16, T17* — **AC-16, AC-17, AC-26, AC-27, AC-30, AC-31, EC-2** (US-3/7/8).
- [ ] **T16 [CLIENT]** `WhereAgentsDisagree` shared component: one row per `DisagreementGroup`,
  a cell per agent (verdict worst-severity+count, or muted static "No finding at this location"
  distinguishable by more than color), "Show only conflicts" toggle (`aria-pressed`, filters to
  `is_conflict`), explicit empty state (EC-9). No pagination/virtualization (EC-10). Untrusted
  finding text (`rationale`/`suggestion`/`title`/`file`) rendered as escaped/inert text — no
  `dangerouslySetInnerHTML` on unsanitized content. — *deps: T2* — **AC-19, AC-20, AC-21, AC-22,
  AC-26, AC-33, EC-9, EC-10** (US-4).
- [ ] **T17 [CLIENT]** Finding actions on the results Tabs+detail surface: reuse `FindingCard`
  (real Accept/Dismiss via `useFindingAction`; real Turn-into-eval via its `EvalCaseModal` +
  `@/lib/hooks/eval`, threading `agentId`/`agentName`); wire **Reply** through
  `useFindingAction({action:'reply', reply})`; render **Learn** as a disabled/no-op stub (no
  Memory write). — *deps: T9, T12* — **AC-24, AC-25, AC-28** (US-5).
- [ ] **T18 [CLIENT]** i18n: add `messages/en/multiAgentReview.json` + `prReview.json` keys for
  picker/Configure/results/disagreement; register the namespace; no hardcoded JSX strings.
  — *deps: T13–T17* — Non-functional (i18n).

### Client test tasks

- [ ] **T19 [TEST-UNIT]** RTL (`userEvent.setup()`, role/label queries, mock only at the network
  boundary): picker renders a checkbox + time hint per agent and "—" without history (AC-1),
  button disabled at 0 checked (AC-3), checking N + click starts a run targeting those ids
  (AC-2 unit-level intent); Configure aggregate max/sum + approximate note + disabled-without-PR
  (AC-14, AC-15, AC-29); disagreement did-not-flag string + conflicts filter + worst+count +
  empty state (AC-20, AC-21, AC-33, EC-9); view-mode toggle renders same data + shared block
  (AC-26); Learn stub is inert (AC-25). — *deps: T13–T18*.

> **e2e ACs (AC-2, AC-4, AC-16, AC-17, AC-27, AC-30):** the spec marks these `verify: e2e`.
> **Confirmed out of scope for this worktree** — `e2e/` belongs to a different worktree in this
> initiative. This plan covers their logic at unit/it level only (T10/T19); browser e2e specs
> under `e2e/` are deferred to whichever worktree owns that package.

## 9. Skills per task

| Task | Skills (invoke before editing) |
|---|---|
| T1, T2 | [zod](../skills/zod/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md) |
| T3 | [drizzle-orm-patterns](../skills/drizzle-orm-patterns/SKILL.md), [postgresql-table-design](../skills/postgresql-table-design/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md) |
| T4, T5, T8 | [onion-architecture](../skills/onion-architecture/SKILL.md), [fastify-best-practices](../skills/fastify-best-practices/SKILL.md), [drizzle-orm-patterns](../skills/drizzle-orm-patterns/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md), [security](../skills/security/SKILL.md) |
| T6, T7 | [onion-architecture](../skills/onion-architecture/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md) (pure domain — no Fastify/Drizzle imports) |
| T9 | [onion-architecture](../skills/onion-architecture/SKILL.md), [fastify-best-practices](../skills/fastify-best-practices/SKILL.md), [drizzle-orm-patterns](../skills/drizzle-orm-patterns/SKILL.md), [zod](../skills/zod/SKILL.md), [security](../skills/security/SKILL.md) |
| T10, T11 | [onion-architecture](../skills/onion-architecture/SKILL.md), [drizzle-orm-patterns](../skills/drizzle-orm-patterns/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md) |
| T12 | [react-best-practices](../skills/react-best-practices/SKILL.md), [next-best-practices](../skills/next-best-practices/SKILL.md), [frontend-architecture](../skills/frontend-architecture/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md) |
| T13, T14, T15, T16, T17 | [frontend-architecture](../skills/frontend-architecture/SKILL.md), [next-best-practices](../skills/next-best-practices/SKILL.md), [react-best-practices](../skills/react-best-practices/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md), [security](../skills/security/SKILL.md) (untrusted finding text render) |
| T18 | [frontend-architecture](../skills/frontend-architecture/SKILL.md), [next-best-practices](../skills/next-best-practices/SKILL.md) |
| T19 | [react-testing-library](../skills/react-testing-library/SKILL.md), [react-best-practices](../skills/react-best-practices/SKILL.md), [typescript-expert](../skills/typescript-expert/SKILL.md) |

## 10. File ownership (single-agent — ONE ordered sequence)

Single-agent mode: **no** parallel file-ownership partition. One `implementer` executes T1→T19
top-to-bottom. Natural ordering and hard dependencies:

- **Shared contracts first** (T1, T2) — both vendored copies each; everything downstream types
  against them.
- **Server next** (T3→T9), in dependency order: schema+migration (T3) → resolver (T4) →
  persistence (T5) → estimates (T6) & grouping (T7) [independent of each other] → read
  service+routes (T8, needs T5/T6/T7) → reply (T9). Keep `pnpm lint:arch` + `pnpm typecheck`
  green after each.
- **Server tests** (T10, T11) once their production tasks land.
- **Client** (T12→T18): hooks (T12) before UI; `WhereAgentsDisagree` (T16) + finding actions
  (T17) before the results page (T15) that composes them; picker (T13) + Configure (T14) after
  hooks; i18n (T18) last.
- **Client tests** (T19) last.

Reuse anchors (read the ONE cited file, don't re-explore):
- Subset validation + run kickoff → `server/src/modules/reviews/service.ts:46` (resolveTargets),
  `:116` (runReview), `repository/run.repo.ts:131` (createAgentRun).
- Cancel-all → mirror `service.ts:98` (`cancelRun`) + `run.repo.ts:94` (`cancelRunIfRunning`).
- Member/run read shapes → `run.repo.ts:40` (`listRunsForPull` maps run→DTO — copy field names).
- Zero-LLM IT harness → `server/test/smart-diff.it.test.ts` + `server/INSIGHTS.md:20`.
- Picker replacement → `client/.../RunReviewDropdown/RunReviewDropdown.tsx` (current caller:
  `PrDetailHeader.tsx:84`); run hook `client/src/lib/hooks/reviews.ts:124` (`useRunReview`).
- Real eval + accept/dismiss reuse → `client/.../FindingCard/FindingCard.tsx` (already wires
  `EvalCaseModal` + accept/dismiss); reply path `client/src/lib/hooks/reviews.ts:145`.
- Trace drawer reuse → `client/.../pulls/[number]/_components/RunTraceDrawer/RunTraceDrawer.tsx`
  (relocate to `client/src/components/RunTraceDrawer/` first, T15 step 0); open-by-query-param
  pattern to copy → `pulls/[number]/page.tsx:136-144` (`traceRunId` + `setParam("trace", id)`).
  Note the PR page's call site does NOT pass `running` — the multi-agent page must (T15 step 3),
  so the drawer defaults to the Live log tab for an in-flight member.

## 11. Acceptance criteria (runnable)

- `cd server && pnpm typecheck` — green (both vendored contract copies + server compile).
- `cd server && pnpm lint:arch` — **0 errors** (domain `grouping.ts`/`estimate.ts` import no
  Fastify/Drizzle; service imports no Drizzle; routes call one service method; cross-module repo
  access only via `container`).
- `cd server && pnpm exec vitest run --exclude '**/*.it.test.ts'` — grouping + estimate unit
  tests pass (**AC-13, AC-14, AC-19, AC-20, AC-21, AC-22, AC-29, AC-33**).
- `cd server && pnpm exec vitest run .it.test` — multi-agent IT passes incl. the
  `mock.calls.length === 0` zero-LLM assertion (**AC-5, AC-6, AC-7, AC-8, AC-9, AC-10, AC-11,
  AC-12, AC-18, AC-23, AC-24, AC-28, AC-31, AC-32**). Requires Docker (testcontainers Postgres)
  + `cd server && pnpm db:migrate` against the Dockerized DB first (migrations do NOT run on
  boot).
- `cd client && pnpm typecheck` — green.
- `cd client && pnpm test` — picker/Configure/disagreement/view-mode/Learn-stub RTL pass
  (**AC-1, AC-3, AC-14, AC-15, AC-20, AC-21, AC-25, AC-26, AC-29, AC-33**).
- `verify: e2e` ACs (AC-2, AC-4, AC-16, AC-17, AC-27, AC-30): logic covered by unit/it here;
  browser e2e is confirmed out of scope for this worktree (`e2e/` belongs to another worktree).

## 12. Risks / do-not-touch

- **Reply half-wired (AC-24)** — server route + handler + persistence missing; T9 completes it
  (confirmed in scope, §2).
- **Migrations are regenerate-only** — after schema edits (T3) run `pnpm db:generate`; never
  hand-edit `server/src/db/migrations/**`. Adding two columns (`agent_runs.multiAgentRunId`,
  `findings.reply`) in one generate keeps it a single migration.
- **Vendored contracts, two copies** — `RunRequest` (platform.ts) and the new multi-agent
  shapes (review-api.ts) must be edited **identically** in `server/src/vendor/shared/` **and**
  `client/src/vendor/shared/`; forgetting one side compiles locally but fails the other
  package's typecheck. Grep contract fixtures (`server/test/contracts.test.ts`, client
  `RunTraceDrawer.test.tsx`) for `.nullable()`-required breakage.
- **Do NOT touch** `agent-runner/`, the CI-runner path (`source='ci'`, CI Runs page),
  Per-Agent Stats, real Memory write, or the `executeRuns`/`runOneAgent` core loop (record the
  `multi_agent_runs` link in `runReview`, not inside the executor).
- **Zero added LLM/network cost** — estimates + grouping read only persisted data; no `llm`
  import on those paths (the absence IS the guarantee, mirrors `modules/smart-diff/`). Enforced
  by the IT zero-call assertion.
- **Untrusted finding text** — `title`/`rationale`/`suggestion`/`file` derive from the PR diff
  via the LLM; render escaped/inert (no `dangerouslySetInnerHTML` on unsanitized content);
  grouping keys only on structured `file`/`start_line`/`end_line`/`category`.
- **Deterministic grouping perf** — target < 50 ms for a few hundred findings, no I/O beyond the
  run's findings; no pagination in v1 (EC-10, accepted).

## 13. Implementer contract

- **Read before edit.** Re-read this plan's cited `file:line` anchors and the touched module's
  `INSIGHTS.md` just-in-time before each task.
- **One task at a time**, in T1→T19 order; respect the stated deps.
- **Invoke the §9 skills** for a task before editing its files.
- After each **server** task: `pnpm typecheck` + `pnpm lint:arch` + affected unit tests.
- After each **client** task: `pnpm typecheck` + affected `pnpm test`.
- Edit **both** vendored contract copies for any shared-contract change.
- Do **not** commit/push, run migrations against a real DB beyond the test flow, or touch
  do-not-touch paths (§12). You are not the final gate — `pr-self-review` runs at commit.

## Dependency diagram

```mermaid
flowchart TD
  T1[T1 RunRequest agentIds] --> T4[T4 resolveTargets subset]
  T2[T2 multi-agent contracts] --> T6[T6 estimates]
  T2 --> T7[T7 grouping heuristic]
  T2 --> T8
  T3[T3 schema + migration] --> T4
  T3 --> T5[T5 multi_agent_runs persist+link]
  T3 --> T9[T9 reply action]
  T4 --> T5
  T5 --> T8[T8 read service + routes]
  T6 --> T8
  T7 --> T8
  T4 --> T10[(T10 IT tests)]
  T5 --> T10
  T8 --> T10
  T9 --> T10
  T6 --> T11[(T11 unit tests)]
  T7 --> T11
  T1 --> T12[T12 client hooks]
  T8 --> T12
  T12 --> T13[T13 PR picker]
  T12 --> T14[T14 Configure page]
  T2 --> T16[T16 WhereAgentsDisagree]
  T9 --> T17[T17 finding actions]
  T12 --> T17
  T16 --> T15[T15 results page]
  T17 --> T15
  T12 --> T15
  T13 --> T18[T18 i18n]
  T14 --> T18
  T15 --> T18
  T18 --> T19[(T19 client unit tests)]
```
