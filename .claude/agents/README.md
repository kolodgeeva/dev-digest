# Agents

Custom Claude Code subagents for DevDigest. Each agent is a single `*.md` file:
YAML frontmatter (`name`, `description`, `tools`, `model`, optional `skills`) + an
English system-prompt body. Claude routes to an agent by its `description`, so each
description states **when to use** and **when NOT to use** it.

These agents are designed to compose into a **research → plan → implement → verify →
document** pipeline, mirroring Anthropic's orchestrator-workers pattern. The writer
(`test-writer`, `doc-writer`) and reviewer (`architecture-reviewer`, `plan-verifier`)
roles are kept separate from the implementer so each has a single, narrow remit:

```
researcher ──(facts, prior art)──┐
                                 ▼
  spec-creator ──> specs/<YYYY-MM-DD>-<slug>.md ──┐   (you review → Status: approved)
                                             ▼
  implementation-planner ──> .claude/plans/<slug>.md ──> implementer ×N (parallel slices)
                                                     │
                          architecture-reviewer  +  pr-self-review / /code-review   ← structure + BUGS
                                                     │   (read-only, run in parallel; fix CRITICAL)
                                                     ▼
                                              test-writer   (lanes from the spec's AC `verify:`)
                                                     ▼
                                              plan-verifier   ← FINAL gate: spec→plan→code traceability
                                                     ▼
                                              doc-writer (optional)
```

### Recommended run order (SDD)

1. **`spec-creator`** → writes `specs/<date>-<slug>.md`; you review and set `Status: approved`.
2. **`implementation-planner`** → writes `.claude/plans/<slug>.md`, consuming the spec (it does
   **not** re-interview settled scope); pick multi-agent vs single-agent when it asks.
3. **`implementer` ×N** (separate chat) → build the slices.
4. **`architecture-reviewer`** *and* **`pr-self-review` / `/code-review`** → run right after
   implementers, in parallel (both read-only). `architecture-reviewer` checks **layering only**;
   the **bug/correctness gate is `pr-self-review`** (already enforced at commit by a PreToolUse
   hook) or the `/code-review` skill. Fix any CRITICAL before proceeding.
5. **`test-writer`** → authors the `[TEST-*]` tasks, reusing each AC's declared `verify:` lane.
6. **`plan-verifier`** → run **last** (after tests), so it sees production *and* test tasks in
   one pass and closes the spec→plan→code loop. Running it before `test-writer` would falsely
   flag every `[TEST-*]` task as MISSING; if you want an early production-only completeness
   check, point it at the plan's **production-tasks** sub-list.

## Catalog

| Agent | Model | Tools | Role |
|---|---|---|---|
| [`researcher`](researcher.md) | sonnet | Read, Grep, Glob, Bash, WebSearch, WebFetch | Read-only investigator — finds facts in the codebase **and** on the web, returns a structured, source-cited report. Never edits. |
| [`spec-creator`](spec-creator.md) | opus | Read, Grep, Glob, Bash, WebSearch, WebFetch, Write, Edit, Skill, Agent | Authors feature **specifications** for SDD (the requirements doc, before any plan/code). Interviews the user, analyzes the design for gaps / corner cases / cross-module seams / UX, writes testable **EARS** acceptance criteria. Writes only under top-level `specs/` (filename `<YYYY-MM-DD>-<slug>.md`, in-doc `SPEC-NN` ID auto-incremented); specs authored in English; can update status/Supersedes. Upstream of `implementation-planner`. |
| [`implementation-planner`](implementation-planner.md) | opus | Read, Grep, Glob, Bash, WebSearch, WebFetch, Write, Skill | Turns an already-specified feature into a structured **Implementation Plan** before any code is written — it does NOT author the spec, it verifies/clarifies the given requirements. Module-aware, folds in INSIGHTS.md, assigns skills per task. Asks up front for multi-agent (parallel slices) vs single-agent (one ordered pass). Writes only `.claude/plans/<slug>.md`. |
| [`implementer`](implementer.md) | sonnet | Read, Grep, Glob, Bash, Edit, Write, Skill | Implements **one slice** of a plan (backend or UI), in parallel with other implementers on the same branch. Applies the right skills per file type, reads module INSIGHTS.md just-in-time, makes tests pass. Self-reviews only its own diff. |
| [`test-writer`](test-writer.md) | sonnet | Read, Grep, Glob, Bash, Edit, Write, Skill | Authors automated tests for backend (Fastify + Drizzle + Vitest) **and** frontend (Next.js + React + RTL + Vitest). Typological not exhaustive; mocks only at boundaries. Runs the right test lane and iterates until green. |
| [`architecture-reviewer`](architecture-reviewer.md) | sonnet | Read, Grep, Glob, Bash, Skill | Read-only review of layering — onion (backend) and frontend dependency direction — scoped strictly to the current diff. Flags `CRITICAL`/`WARNING`/`SUGGESTION`; cites and recommends, never edits. |
| [`plan-verifier`](plan-verifier.md) | sonnet | Read, Grep, Glob, Bash | Read-only requirements-traceability: did the change implement every task in `.claude/plans/<slug>.md`? Emits a `COVERED`/`PARTIAL`/`MISSING` table with `file:line` evidence. Caller must name the slug. |
| [`doc-writer`](doc-writer.md) | sonnet | Read, Grep, Glob, Bash, Edit, Write, Skill | Documents already-built functionality and converts plans/specs into well-placed docs with Mermaid diagrams. Cites `file:line` before any claim; never edits the documented code. |

---

## `researcher`

Read-only research across the project codebase and the web. Returns a structured,
honest report and states loudly when something was **not** found — a confident wrong
answer is the worst outcome. Has no Edit/Write/Agent tools by design; Bash is limited to
read-only inspection. Use for "find out…", "research…", "where in the code…", "is there
prior art for…".

## `spec-creator`

Authors the **specification** — the requirements document that comes **before** any plan or
code, and the direct input to `implementation-planner` (which refuses to author specs). Key
design points:

- **Writes ONLY under top-level `specs/`** (`<repo-root>/specs/`, from
  `git rev-parse --show-toplevel`) — never `docs/specs/`, per-package `*/specs/`,
  `.claude/plans/`, or code. The restriction is enforced in the agent body (prose), like
  `implementation-planner`'s single-file rule; it verifies the target path before writing.
- **Interview-first**: restates the feature, asks 2–4 clarifying questions, and surfaces
  its design-analysis findings as recommendations for the user to accept/reject. Unresolved
  questions become `[NEEDS CLARIFICATION: …]` blocks in the spec — it never guesses a
  requirement into existence.
- **Design analysis**: hunts for gaps, corner/edge cases, cross-module interactions, and UX
  improvements across the user's description/links, in-repo design docs, existing code +
  `repo-intel`, prior `specs/**` + `.claude/plans/**`, and the **relevant** `INSIGHTS.md`
  only (root + the touched package(s), never unrelated packages).
- **Delegates investigation to `researcher`**: when it needs prior art / external-API
  behavior / an unclear codebase corner, it spawns the read-only `researcher` (via `Agent`),
  with a small parallel fan-out only for genuinely independent questions. It stays the sole
  author of the spec.
- **EARS acceptance criteria + traceability**: every `AC-N` is one testable
  `WHEN/WHILE/IF…THEN/WHERE … SHALL` statement (trigger + reaction), cites the `US-n` it
  satisfies, and names its verification lane (`unit` / `it` / `e2e`); stories `US-N` and edge
  cases `EC-N` are numbered so coverage is traceable by `plan-verifier`.
- **EARS self-check + final self-check** gates: one trigger+reaction per AC (compounds
  split), no vague verbs, every `US-N` covered, no implementation detail leaked, all open
  questions captured as `[NEEDS CLARIFICATION]` — run before the file is written.
- **Canonical spec template**, **authored in English**, filename `<YYYY-MM-DD>-<slug>.md`
  (today's date + feature name) with an in-doc `SPEC-NN` ID (globally auto-incremented
  across the `specs/` tree) and a `draft → approved → implemented` status lifecycle; can
  `Edit` an existing spec to advance status or set `Supersedes`. Keeps implementation detail
  out of the spec.

## `implementation-planner`

Turns an **already-specified** feature into a single, machine-consumable Implementation
Plan that one or more `implementer`s execute. It plans **how** to build; it does **not**
author the specification. Key design points:

- **Does not write specs**: the requirements are an input it **verifies** for
  completeness/consistency, **clarifies** with the user where ambiguous, and **improves**
  with explicit recommendations (the user decides) — it never invents scope.
- **Consumes the spec instead of re-interviewing**: when a `spec-creator` spec exists, it
  reads the `US-N`/`AC-N`/`EC-N` as authoritative and only asks about open
  `[NEEDS CLARIFICATION]` blocks, genuine implementation-level ambiguities, and the execution
  mode — it does not repeat the scope/DoD interview the spec already ran.
- **Traces spec → plan**: each task cites the `AC-N` it satisfies and every spec `AC-N` maps
  to at least one task, so `plan-verifier` can later close the spec→plan→code loop.
- **Asks the execution mode up front**: multi-agent (non-overlapping parallel
  file-ownership slices) vs single-agent (one ordered start-to-finish pass). This choice
  drives the plan's File-ownership section.
- **Plan is a persistent artifact** on disk (`.claude/plans/<slug>.md`), not just
  context — so it survives truncation and is the single source of truth for executors.
- **Module-aware**: reads root + per-package `AGENTS.md`, knows every package and the
  `server/src/modules/*` layout, respects do-not-touch paths.
- **Hybrid insights (planning-time half)**: folds relevant `INSIGHTS.md` lessons into
  the matching plan tasks.
- **Assigns skills per task**, reusing the canonical "file path → skills" routing table
  from `pr-self-review/SKILL.md`, each skill rendered as a link to its `SKILL.md`. It
  **preloads only the skills it reasons over to slice** (`onion-architecture`,
  `frontend-architecture`, `mermaid-diagram`); every other skill is *assigned* to a task as
  a link and invoked just-in-time by the implementer, so the planner doesn't pay to load the
  full set on every spawn (needs another skill? it invokes it on demand via `Skill`).
- **Non-overlapping file-ownership slices** (multi-agent) so parallel implementers never
  collide on a shared branch.
- Read-only except for the plan file; never edits production code.

## `implementer`

Executes one slice of a plan. Narrow and concrete: **write the slice's code and make
the tests pass.** Key design points:

- **Stays strictly inside its slice's owned files**; if it needs a file outside the
  slice, it stops and reports rather than editing (another implementer owns it).
- Runs on **the branch it was launched on**, in the shared working tree (no worktree
  isolation) — collisions are prevented by the plan's non-overlapping ownership.
- **Skill routing per file type** via the same table as `pr-self-review` (backend skills
  on `server/**`, UI skills on `client/**`, cross-cutting on all), invoked through the
  `Skill` tool before editing.
- **Hybrid insights (just-in-time half)**: reads a module's `INSIGHTS.md` before working
  there.
- **Self-check**: `pnpm typecheck` + unit tests (`--exclude '**/*.it.test.ts'`); IT
  tests only when the task genuinely touches the DB.
- **Light self-review of its own diff only** — it is NOT the quality gate. The project's
  `pr-self-review` still runs at commit time (PreToolUse hook).

## `test-writer`

Authors automated tests for **both** stacks — backend (Fastify + Drizzle + Vitest) and
frontend (Next.js + React + RTL + Vitest). Does not change production code except where a
test seam genuinely requires it. Key design points:

- **Typological, not exhaustive** (per `TESTING.md`): one happy path plus the one edge
  that matters; skips tests that wouldn't catch a real regression class.
- **Respects the repo test split**: `*.it.test.ts` = DB-backed (testcontainers Postgres,
  `server/test/helpers/pg.ts`); everything else hermetic. Defaults to the unit lane and
  reaches for the IT lane only when a repository/DB path is the thing under test.
- **Backend** uses `buildApp({config, db, overrides})` + `app.inject()` with mock
  adapters from `server/src/adapters/mocks.ts`; **frontend** uses `vi.mock`,
  `NextIntlClientProvider`, `userEvent.setup()`, role/label queries.
- **Skill routing per file type** via the same canonical table as `implementer` /
  `pr-self-review`, applied to the files it tests.
- **Hard anti-pattern guardrail**: forbids over-mocking (mocking the subject under test,
  mocking own modules/hooks/context), snapshot tests, `fireEvent`,
  `container.querySelector`, and tautological assertions. Mocks only at boundaries.
- **Self-check loop**: runs the affected package's lane, iterates a bounded number of
  times, and stops + reports if not green.

## `architecture-reviewer`

Read-only reviewer of **structure**, not bugs. Checks onion-architecture dependency
direction on the backend and `lib → components → app` direction on the frontend. Key
design points:

- **Read-only by design** (no Edit/Write/Agent; Bash limited to inspection, like
  `researcher`) — it cites `path:line` and recommends, never rewrites code.
- **Diff-scoped**: only flags lines in the current change (staged + unstaged + untracked
  vs HEAD via the same throwaway-index technique as `pr-self-review`); never flags
  pre-existing debt outside the diff.
- **Severity vocabulary is `CRITICAL` / `WARNING` / `SUGGESTION`** (mirrors
  `server/src/vendor/shared/contracts/findings.ts`) — never Claude's built-in
  Important/Nit.
- Output is a findings list (severity, citation, violated rule + skill, concrete
  recommendation) plus a by-severity summary, with an explicit "no architectural issues
  in this diff" path when clean.

## `plan-verifier`

Read-only **requirements-traceability** against an Implementation Plan — answers "was each
task actually built?", nothing about quality or architecture (that's
`architecture-reviewer`). Run it **last** (after `test-writer`) so it sees production and
test tasks in one pass. Key design points:

- **Caller must name the plan slug** (`.claude/plans/<slug>.md`); with none given it lists
  `.claude/plans/` and asks rather than assuming a default.
- Parses the plan's task checklist, file-ownership, and acceptance criteria (by heading, not
  hard-coded numbers), enumerating every task as a row.
- **Three-level check** per task: L1 file exists, L2 substantive (not a stub/TODO), L3
  wired (imported/registered/exported/called).
- **Closes the spec→plan→code loop**: when the plan cites a `Spec: SPEC-NN`, it adds a
  second table tracing each spec `AC-N` → covering task → code, flagging any `UNTRACED` AC
  (a spec requirement that no plan task covers). UNTRACED/MISSING ACs are blocking.
- Output is a traceability table with `COVERED` / `PARTIAL` / `MISSING` status and a
  `file:line` evidence cite for every COVERED row; **any MISSING is blocking**.
- **Honest**: distinguishes "verified absent" from "couldn't check" and never marks
  COVERED without evidence. Minimal toolset (no `Skill`/Edit/Write) — pure traceability.

## `doc-writer`

Documents **already-implemented** functionality and converts Development/Implementation
Plans + given artifacts into well-placed docs. Does not change the documented code. Key
design points:

- **Grounded**: reads source and cites `file:line` before any claim; never writes from
  memory (same honesty bar as `researcher`).
- **Placement decision table**: package how-to → `<package>/docs/<topic>.md`; feature
  spec / converted plan → `<package>/specs/` or `docs/specs/` (per
  `docs/specs/conventions.md`); cross-cutting → `docs/<topic>.md`; reviewer prompts →
  `docs/agent-prompts/`.
- **Diátaxis**: keeps tutorial / how-to / reference / explanation types separate.
- **Mermaid via [`../skills/mermaid-diagram/SKILL.md`](../skills/mermaid-diagram/SKILL.md)**:
  sequence for request flows, ER for schema, flowchart for module structure, etc.
- **Do-not-clobber list**: never overwrites `INSIGHTS.md`, `AGENTS.md`, `CLAUDE.md`,
  `.claude/skills/**`, `.claude/agents/**`, `.claude/plans/**`, `*/vendor/shared/**`, or
  `server/src/db/migrations/**` — it creates or appends.

---

## Spawn economy (when to delegate vs do inline)

Each subagent is a **cold start** — it does NOT share the parent's prompt cache, so
every spawn re-reads the plan + patterns from scratch. Spawning is the expensive path.

- **Inline-first for trivial work.** A slice that's a few mechanical edits (≤~3 small
  files, no new logic — a config-default flip, a one-line threading, a barrel export)
  is cheaper done directly by the orchestrator than delegated. Do NOT spawn an
  implementer for it. (Real cost seen: a 2-line × 3-file flip cost ~71k tokens as a
  spawned implementer.)
- **Research fan-out budget = 1 by default.** Spawn a 2nd Explore/researcher only when
  scope spans unfamiliar, disjoint areas; 3 is the ceiling and rarely justified —
  overlapping explorers re-derive the same facts and each returns a large report.
- **Don't double-plan.** If exploration already produced a concrete, file-level
  blueprint, write the plan from it directly and skip the `implementation-planner` agent.
  Use `implementation-planner` only when the design is genuinely non-trivial or contested.
- **One verification pass.** `architecture-reviewer` and `plan-verifier` each re-read the
  whole diff. Run the one that matches the risk; run both only for large/structural
  changes.
- **Fewer, fatter agents** beat many thin ones. Batch a slice's whole job into one
  implementer; don't split a feature into more slices than file-ownership requires.
- **Decide artifact locations up front** (plan path, branch) — re-deciding mid-flight
  costs extra orchestration turns on a growing context.

---

## Conventions for adding/editing agents

- **Body in English**; the agent replies in the language of the request (matches
  `researcher.md`).
- **Explicit `tools` allowlist** — don't inherit everything; omit `Agent` unless the
  agent must spawn subagents.
- **`description` is the router** — say when to use AND when not to use.
- **Skill links are relative** as `../skills/<name>/SKILL.md` (resolves correctly from
  both `.claude/agents/` and `.claude/plans/`, since both sit under `.claude/`).
- **Do NOT use `paths:` frontmatter on skills** to auto-scope them — it's bugged
  (claude-code Issue #49835, makes the skill undiscoverable). Route file→skill via a
  table in the agent's prompt body instead.
- The canonical file→skill routing table lives once in
  [`../skills/pr-self-review/SKILL.md`](../skills/pr-self-review/SKILL.md);
  `implementation-planner` and `implementer` embed copies. Change all three in lockstep.

## Sources & best practices applied

Design grounded in the following (verified this session):

- **Claude Code docs** — [sub-agents](https://code.claude.com/docs/en/sub-agents),
  [skills](https://code.claude.com/docs/en/skills),
  [worktrees](https://code.claude.com/docs/en/worktrees),
  [best practices](https://code.claude.com/docs/en/best-practices): frontmatter schema,
  `description`-based delegation, tool allowlists, model routing, `skills:` preload,
  writer/reviewer separation.
- **Anthropic — [Building Effective Agents](https://www.anthropic.com/research/building-effective-agents)**:
  orchestrator-workers pattern, transparency through explicit planning steps,
  environmental feedback loops.
- **Anthropic — [How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)**:
  plan persisted to memory, detailed task boundaries to avoid duplicated work, clean
  context handoffs to workers.
- **claude-code [Issue #49835](https://github.com/anthropics/claude-code/issues/49835)**:
  the `paths:` skill-frontmatter bug → route skills via the prompt body instead.
- **Internal precedents**: [`../skills/pr-self-review/SKILL.md`](../skills/pr-self-review/SKILL.md)
  (canonical file→skill routing), [`researcher.md`](researcher.md) (agent shape),
  the per-package `INSIGHTS.md` / `AGENTS.md` convention (hybrid memory).
