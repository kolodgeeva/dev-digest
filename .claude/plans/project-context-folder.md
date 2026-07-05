# Implementation Plan — Project Context Folder

> Spec: **SPEC-01** — `specs/2026-07-02-project-context-folder.md` (Status: approved).
> Execution mode: **multi-agent** (3 non-overlapping slices).

## 1. Goal

Let a maintainer manually attach repo markdown documents (under configurable `specs`/`docs`/
`insights` roots) to an **agent** and/or a **skill**, storing only **paths + order** (never
text). At review run time, `run-executor` resolves the agent's own attachments **plus** those
inherited from its **enabled** skills, dedupes by resolved repo-relative path (first-occurrence
wins), reads each file from the on-disk repo clone under a token budget (default ≈4000), and
feeds the contents into the **already-wired** `reviewer-core` `specs` slot (`## Project context`,
each `wrapUntrusted`). The run trace then reports exactly which documents were injected and their
token size via a widened `RunTrace.specs_read`. **Zero new LLM calls.** This closes the existing
seam where `run-executor.ts` hard-codes `specs_read: []` and never populates the `specs` slot.

## 2. Requirement check

- Spec is approved; the 5 clarifications are **resolved and fixed** — consumed as-is, not
  re-litigated. Every `US-1..7` and `AC-1..19` is traced to a task in §8 (see the AC→task map
  there). No AC is left uncovered.
- **Verified in codebase** (real seams confirmed):
  - `reviewer-core` `specs` slot IS wired: `ReviewInput.specs?: string[]`
    (`reviewer-core/src/review/run.ts:60`, passed at `:140`), rendered as `## Project context`
    with `wrapUntrusted('spec-<i>', …)` and the `INJECTION_GUARD`
    (`reviewer-core/src/prompt.ts:101,121,159`). `PromptAssembly.specs` already exists in the
    contract (`server/src/vendor/shared/contracts/trace.ts:43`) and is populated into
    `outcome.assembly` — so **AC-18 comes for free** once run-executor passes `specs`.
  - The wiring gap is real: `run-executor.ts` never passes `specs` to `reviewPullRequest`
    (`server/src/modules/reviews/run-executor.ts:209-239`) and hard-codes `specs_read: []` at
    **:309** (happy path) and **:481** (`traceFromBuffer` failure path).
  - Clone read helper exists: `readClone(clonePath, file)` = `readFile(join(clonePath, file))`
    (`server/src/modules/repo-intel/service.ts:781`); `repos.clonePath` column
    (`server/src/db/schema/repos.ts:16`); repo walk `walkClone` (`repo-intel/pipeline/walk.js`).
  - Ordering precedent: `agent_skills.order` integer (`server/src/db/schema/agents.ts:51-63`);
    `agents.linkedSkills(agentId)` returns enabled skills in `order` asc
    (`server/src/modules/agents/repository.ts:191-199`), reused by
    `run-executor.buildSkillBlocks` (`run-executor.ts:395-409`).
  - A deterministic tokenizer port already exists: **`container.tokenizer`** (used by
    `renderRepoMap`, `repo-intel/pipeline/full.ts:234`) — **reuse it**, do NOT add an estimator.
  - Facade precedent: `container.repoIntel` (`RepoIntel` port,
    `server/src/platform/container.ts:120-123`) — mirror it for the new project-context resolver.
  - `RunTrace.specs_read` is `z.array(z.string())` (`trace.ts:87`) — widen in place to
    `SpecRead[]`. Fixtures to update: `server/test/contracts.test.ts`,
    `client/.../RunTraceDrawer.test.tsx:15`, and the `traceFromBuffer`/happy-path defaults.
- **Implementation recommendations** (accepted as the plan's default; flag to user if any is
  unwanted):
  1. **Storage of attachments** → new join tables `agent_context_docs` and `skill_context_docs`
     (columns: owner id FK, `path text`, `order integer`), mirroring `agent_skills` rather than a
     jsonb blob. Rationale: ordering + dedupe + "used by N agents" aggregation are all trivial SQL
     and consistent with the `agent_skills.order` precedent. Requires a **regenerated** migration.
  2. **Per-repo root config** → a jsonb column `repos.context_roots`
     (`{ specs: string[]; docs: string[]; insights: string[] }`, default
     `{specs:["specs"],docs:["docs"],insights:["insights"]}`). Regenerated migration.
  3. **New module** `server/src/modules/project-context/` owns discovery (reader), preview,
     token counting, roots config, "used by N agents", and the run-time resolver — exposed to
     `run-executor` through a `container.projectContext` facade (no cross-module import).
- **Open questions / residual assumptions**: token-budget config surface — plan puts the default
  (`4000`) in the module's `constants.ts` with an env/workspace-settings override hook; if the
  user wants it in the Agent editor UI that is an added CLIENT task (not currently planned — spec
  says "configured", not "per-agent UI").

## 3. Execution mode

**multi-agent** — 3 non-overlapping file-ownership slices:
- **Slice A — SHARED contracts** (`*/vendor/shared/**`, both server & client copies). Lands
  **first** (blocks B and C).
- **Slice B — SERVER** (`server/src/**` non-vendored + `server/test/**`). Parallel with C.
- **Slice C — CLIENT** (`client/src/**` non-vendored + client tests). Parallel with B.

## 4. Scope

**In scope** (from spec Goals): discovery reader over the clone; Project Context page; agent
Context tab + skill "Project context to use" section (store paths + order); run-time resolve →
dedupe → budget → inject into `specs`; widened `specs_read` + trace UI; "Used by N agents"
(display-only); per-repo root config; token counts in editors + trace; zero new LLM calls.

**Out of scope** (spec Non-goals): auto/flash spec selection; the L06 conformance/merge-block
agent; editing document content from the attach UI; non-`.md`/out-of-repo attachments;
embeddings/semantic ranking/chunk selection; the "Indexed … chunks" + "COVERAGE" ring analytics.

## 5. Module map consulted

| Package / module | Why |
|---|---|
| `reviewer-core/src/{prompt,review/run}.ts` | Confirm `specs` slot + `PromptAssembly.specs` (reuse, no edit). |
| `server/src/modules/reviews/run-executor.ts` | Core wiring gap: add resolve-context step, pass `specs`, populate `specs_read` + trace. |
| `server/src/modules/repo-intel/**` | Clone read (`readClone`, `walkClone`), `repos.clonePath`, facade pattern to mirror. |
| `server/src/modules/agents/**`, `skills/**` | Attachment persist/list; `linkedSkills` enabled-order precedent. |
| `server/src/modules/project-context/**` (NEW) | Reader + resolver + roots config + used-by-N. |
| `server/src/db/schema/{agents,skills,repos}.ts` | New join tables + `context_roots` column. |
| `server/src/platform/container.ts` | Wire `projectContextRepo` + `projectContext` facade. |
| `*/vendor/shared/contracts/{trace,knowledge}.ts` + new `context.ts` | Widen `specs_read`; add `ContextDocument`/`ContextAttachment`/`SpecRead`; extend Agent/Skill DTOs. |
| `client/src/app/{agents/[id],skills}/**` | Context tab (mirror `SkillsTab`) + skill context section. |
| `client/src/app/project-context/**` (NEW) | Project Context page (mirror `/conventions` global-route + `useActiveRepo`). |
| `client/.../RunTraceDrawer/**` | Widened `specs_read` render + `## Project context` block. |

## 6. Insights to respect

- **Both vendored contract copies edited identically, no sync script** — every contract change is
  two edits (`server/src/vendor/shared/**` AND `client/src/vendor/shared/**`); forgetting one side
  compiles locally but fails the other package's typecheck. Root `INSIGHTS.md:31`. → Slice A owns
  BOTH copies to guarantee identical edits.
- **`nullable ≠ optional` in shared contracts** — a new required-but-nullable field breaks every
  fixture missing it; use `.nullish()` for truly-optional keys, and grep+update fixtures
  (`server/test/contracts.test.ts`, client trace tests). `server/INSIGHTS.md:46`.
- **Grep for scaffolding first** — parts of this feature are pre-wired (the `specs` slot,
  `PromptAssembly.specs`, `container.tokenizer`); do NOT recreate them. `server/INSIGHTS.md:17`.
- **Cross-module coupling is lint-enforced** — a service must NOT `new XRepository` or import a
  sibling module's repository/`db/schema`/`drizzle`; expose foreign repos/facades on
  `platform/container.ts` (the only composition root). Importing a sibling's pure `helpers.ts` is
  the only accepted `warn` (precedent: `run-executor → skills/helpers`). `server/INSIGHTS.md:29`.
  Run `pnpm lint:arch` before done. `server/INSIGHTS.md:34`.
- **Zero-LLM guarantee = no `llm` import** — the resolve-context path must not import
  `llm`/`resolveAvailableLlm`; prove it in IT by injecting mock providers + empty secrets and
  asserting `mock.calls.length === 0`. `server/INSIGHTS.md:20,28,24`.
- **Route IT tests live in `server/test/*.it.test.ts`** (not under `src/`), gate on Docker via
  `dockerAvailable()`, `startPg()` + `seed(db)`, drive with `app.inject`. `server/INSIGHTS.md:19`.
- **Best-effort degrade mirrors repo-intel** — missing clone / unreadable doc / over-budget →
  skip + log, never fail the run (AC-16, EC-11). Pattern: `run-executor` enrichment try/catch
  returning `undefined`/`[]` (`run-executor.ts:186-194,416-453`).
- **Global-route repo-scoped page** reads `useActiveRepo()` (not params), gates hooks on
  `enabled: !!repoId`, adds a nav item in `vendor/ui/nav.ts` + `activeKeyFor`. Mirror
  `/conventions`. `client/INSIGHTS.md:32`.
- **RSC/barrel trap** — client pages are `"use client"`; new boundary/special files pulling the
  ui barrel need `"use client"`. `client/INSIGHTS.md:22`.
- **jsdom lacks `scrollIntoView`** and design tokens are CSS vars — relevant if the Context tab
  reuses diff/preview widgets. `client/INSIGHTS.md:31`.
- **Server components must not import the `@devdigest/ui` barrel** (recharts RSC crash) —
  keep new pages client-side. `client/INSIGHTS.md:22`.

## 7. Files to modify / create

### Slice A — SHARED contracts (both copies: `server/src/vendor/shared/` AND `client/src/vendor/shared/`)
- **modify** `contracts/trace.ts` — add `SpecRead = z.object({ path, tokens })`; change
  `specs_read: z.array(z.string())` → `z.array(SpecRead)`. (`PromptAssembly.specs` already
  exists — leave it.)
- **create** `contracts/context.ts` — `ContextFolderType = z.enum(['specs','docs','insights'])`,
  `ContextDocument`, `ContextAttachment`, `RepoContextRoots`.
- **modify** `contracts/knowledge.ts` — add `context_docs: z.array(ContextAttachment).default([])`
  to `Agent` and to `Skill` (and to `AgentVersionConfig` snapshot for reproducibility).
- **modify** the contracts barrel/`index.ts` in each copy — export `./context`.

### Slice B — SERVER
- **create** `server/src/modules/project-context/{routes,service,repository,helpers,constants,types}.ts`
- **modify** `server/src/modules/index.ts` — register `projectContext` plugin (one import + entry).
- **modify** `server/src/db/schema/agents.ts` — `agentContextDocs` join table.
- **modify** `server/src/db/schema/skills.ts` — `skillContextDocs` join table.
- **modify** `server/src/db/schema/repos.ts` — `contextRoots` jsonb column.
- **modify** `server/src/db/schema.ts` barrel (if join tables need export) — confirm.
- **regenerate** migration via `pnpm db:generate` (⚠ never hand-edit `db/migrations/**`).
- **modify** `server/src/platform/container.ts` — add `projectContextRepo` getter + a
  `projectContext` facade (`ProjectContext` port) mirroring `repoIntel`.
- **modify** `server/src/modules/agents/{repository,service,routes,helpers}.ts` — persist/list
  agent context attachments (paths + order); include `context_docs` in the Agent DTO + version
  snapshot.
- **modify** `server/src/modules/skills/{repository,service,routes,helpers}.ts` — same for skills.
- **modify** `server/src/modules/reviews/run-executor.ts` — new `buildProjectContext(agent, repo,
  runLog)` resolve step (agent docs + inherited enabled-skill docs → union+dedupe → path-safety →
  read from clone → token budget → `{ specs: string[]; specsRead: SpecRead[] }`); pass
  `...(specs.length ? { specs } : {})` to `reviewPullRequest`; set `specs_read: specsRead` at
  `:309` and the `traceFromBuffer` default at `:481`.
- **create** IT: `server/test/project-context.it.test.ts` (attach/order persist, run injection,
  `specs_read` populate, unreadable-skip, zero-LLM). **create** unit tests colocated for reader
  glob / path-safety / dedupe / budget / token count.
- **modify** `server/test/contracts.test.ts` — `specs_read` fixture → `SpecRead[]`.

### Slice C — CLIENT
- **create** `client/src/app/project-context/{page.tsx,_components/**,_lib/**}` — Project Context
  page (list docs: path + folderType badge + tokens + used-by-N; filter/preview).
- **modify** `client/src/vendor/ui/nav.ts` + `client/src/app/.../app-shell/helpers.ts`
  (`activeKeyFor`) — add the `project-context` nav entry. (nav.ts is under `vendor/ui/` — confirm
  editability; if truly do-not-touch, add via the same mechanism `/conventions` used.)
- **create** `client/src/app/agents/[id]/_components/AgentEditor/_components/ContextTab/**` —
  mirror `SkillsTab/`; toggle + reorder + filter + token total; register the tab in `AgentEditor`.
- **modify** `client/src/app/skills/_components/SkillEditor/**` — add "Project context to use"
  section (toggle + filter + token total).
- **create/modify** `client/src/lib/hooks/` — TanStack Query hooks for docs listing, agent/skill
  attachment read+save.
- **modify** `client/.../RunTraceDrawer/_components/TraceBody/TraceBody.tsx` + `styles.ts` —
  render widened `specs_read` (path + tokens); ensure the `## Project context` prompt block shows
  (label "Project context — attached specs (untrusted)"). `PromptAssembly.specs` render already
  exists at `TraceBody.tsx:85` — relabel/verify.
- **modify** `client/.../RunTraceDrawer/RunTraceDrawer.test.tsx` — `specs_read` fixture →
  `[{path,tokens}]`; add assertion for the rendered docs.
- **modify** `client/messages/*.json` (i18n) — new keys for the page, tabs, token labels.

## 8. Ordered task checklist

Two sub-lists: **production** then **tests**. Each task lists label, deps, and the `AC-N`/`US-N`
it satisfies.

### Production tasks

**Slice A (blocks B & C) — SHARED contracts**
- [ ] **A1 [SHARED]** Add `SpecRead` + widen `RunTrace.specs_read` → `SpecRead[]` in BOTH
  `trace.ts` copies. — deps: none — **AC-17** (US-6).
- [ ] **A2 [SHARED]** Create `contracts/context.ts` (`ContextFolderType`, `ContextDocument`,
  `ContextAttachment`, `RepoContextRoots`) + barrel export, in BOTH copies. — deps: none —
  **AC-1,AC-2,AC-5,AC-9** (US-1,2,4).
- [ ] **A3 [SHARED]** Extend `Agent` + `Skill` (+ `AgentVersionConfig`) DTOs with
  `context_docs: ContextAttachment[]` in BOTH copies. — deps: A2 — **AC-5,AC-7** (US-2,3).

**Slice B — SERVER**
- [ ] **B1 [SERVER]** Schema: `agentContextDocs`, `skillContextDocs` join tables (`path`,`order`)
  + `repos.contextRoots` jsonb (default triple). — deps: A2 — **AC-2,AC-5,AC-6,AC-7,AC-10** (US-2,3).
- [ ] **B2 [SERVER]** Regenerate migration (`pnpm db:generate`); do NOT hand-edit. — deps: B1.
- [ ] **B3 [SERVER]** `project-context` module: reader/discovery — glob `.md` under the repo's
  configured roots at any depth, map each to its `folderType`, exclude non-`.md`/binary/unreadable
  and any path resolving outside the clone root (path-safety + symlink `realpath` check); return
  `ContextDocument[]` with `bytes`+`tokens` (via `container.tokenizer`) and `usedByAgents`
  (aggregated from attachment tables). Preview + token-count endpoints. — deps: A2, B1 —
  **AC-1,AC-2,AC-3,AC-4,AC-8,AC-9,AC-19** (US-1,4).
- [ ] **B4 [SERVER]** `project-context` run-time **resolver** (pure-ish infra): given agent docs +
  inherited enabled-skill docs, union in order (agent first, then skills in skill-order),
  first-occurrence dedupe by resolved repo-relative path, reject escaping paths, read each from the
  clone, apply the token budget in order (skip overflow, record skipped), skip unreadable →
  return `{ specs: string[]; specsRead: SpecRead[] }`. Degrade to empty when no clone. — deps: B3
  — **AC-11,AC-13,AC-15,AC-16,AC-19**, EC-1..12 (US-5,7).
- [ ] **B5 [SERVER]** Container wiring: `projectContextRepo` getter + `projectContext` facade
  (`ProjectContext` port) mirroring `repoIntel`. — deps: B3,B4.
- [ ] **B6 [SERVER]** Agents module: persist/reorder/list agent context attachments (paths+order,
  never text); expose `context_docs` in Agent DTO + version snapshot; routes. — deps: A3,B1 —
  **AC-5,AC-6,AC-10** (US-2).
- [ ] **B7 [SERVER]** Skills module: persist/list skill context attachments; expose in Skill DTO;
  routes. — deps: A3,B1 — **AC-7,AC-10** (US-3).
- [ ] **B8 [SERVER]** `run-executor.ts`: add `buildProjectContext` resolve step (via
  `container.projectContext`), pass `...(specs.length ? { specs } : {})` to `reviewPullRequest`,
  set `specs_read: specsRead` at `:309` and the `traceFromBuffer` default `:481`; omit the section
  entirely when empty (baseline-identical). — deps: B4,B5,A1 —
  **AC-11,AC-12,AC-14,AC-15,AC-16,AC-17,AC-18,AC-19** (US-5,6).

**Slice C — CLIENT**
- [ ] **C1 [CLIENT]** Query hooks: docs listing (`enabled:!!repoId`), agent/skill attachment
  read+save. — deps: A2,A3 — **AC-1,AC-5,AC-7,AC-9**.
- [ ] **C2 [CLIENT]** Project Context page (`/project-context`, `useActiveRepo`) + nav entry +
  `activeKeyFor` mapping: list path + folderType badge + tokens + "Used by N agents"; filter +
  preview. — deps: C1 — **AC-1,AC-2,AC-8,AC-9** (US-1,4), **US** used-by-N (Q5).
- [ ] **C3 [CLIENT]** Agent editor **Context** tab (mirror `SkillsTab`): toggle/reorder/filter +
  live token total; wire save. — deps: C1 — **AC-5,AC-6,AC-8,AC-9** (US-2,4).
- [ ] **C4 [CLIENT]** Skill editor "Project context to use" section: toggle/filter + token total.
  — deps: C1 — **AC-7,AC-9** (US-3,4).
- [ ] **C5 [CLIENT]** RunTraceDrawer: render widened `specs_read` (path + tokens) and the
  `## Project context` untrusted prompt block. — deps: A1 — **AC-17,AC-18** (US-6).
- [ ] **C6 [CLIENT]** i18n keys for all new UI. — deps: C2,C3,C4,C5.

### Test tasks

- [ ] **B-T1 [TEST-UNIT]** Reader: glob matches `**/{configured-roots}/**/*.md`; excludes
  non-`.md`/binary/unreadable; path-safety rejects `..`/absolute/symlink-escape; custom-root →
  `folderType` mapping. — **AC-2,AC-3,AC-4** (verify: unit).
- [ ] **B-T2 [TEST-UNIT]** Resolver: agent-first + skill-order merge; first-occurrence dedupe by
  resolved path (AC-13); in-order budget fill + skip-overflow record (AC-15); empty → omit
  (AC-14); each doc `wrapUntrusted` inside `## Project context` (AC-12); no `llm` import
  (AC-19). — **AC-12,AC-13,AC-14,AC-15,AC-19** (verify: unit).
- [ ] **B-T3 [TEST-UNIT]** Token count: deterministic via `container.tokenizer`, no network
  (AC-9,AC-19). Preview returns on-disk content (AC-8).
- [ ] **B-T4 [TEST-IT]** `project-context.it.test.ts`: discovery lists repo `.md`s (AC-1);
  attach persists path+order, reorder round-trips (AC-5,AC-6); skill attach persists (AC-7); no
  text baked into agent/skill metadata (AC-10); run injects agent+inherited docs into `specs` and
  populates `specs_read` with path+tokens (AC-11,AC-17); unreadable/moved doc skipped, run
  completes (AC-16); assert `mock.calls.length===0` for the resolve path (AC-19). — deps: B2–B8.
- [ ] **B-T5 [TEST-UNIT]** `contracts.test.ts` updated for widened `specs_read`.
- [ ] **C-T1 [TEST-UNIT/RTL]** Context tab: toggling/reordering updates the token total and the
  save payload (paths+order). — **AC-5,AC-6,AC-9**.
- [ ] **C-T2 [TEST-UNIT/RTL]** RunTraceDrawer renders `specs_read` entries (path + tokens) and the
  untrusted Project-context block; fixture updated. — **AC-17,AC-18**.

**AC coverage check**: AC-1✓B3/C2/B-T4 · AC-2✓B1/B3/B-T1 · AC-3✓B3/B-T1 · AC-4✓B3/B-T1 ·
AC-5✓B6/C3/B-T4 · AC-6✓B6/C3/B-T4 · AC-7✓B7/C4/B-T4 · AC-8✓B3/C2-C3/B-T3 · AC-9✓B3/C1-C4/B-T3 ·
AC-10✓B6/B7/B-T4 · AC-11✓B4/B8/B-T4 · AC-12✓B4/B8/B-T2 · AC-13✓B4/B-T2 · AC-14✓B8/B-T2 ·
AC-15✓B4/B-T2 · AC-16✓B4/B8/B-T4 · AC-17✓A1/B8/C5/B-T4 · AC-18✓B8/C5/C-T2 · AC-19✓B3/B4/B8/B-T2/B-T4.
**No AC uncovered.**

## 9. Skills per task

- **A1–A3 [SHARED]** (Zod contracts): [zod](../skills/zod/SKILL.md),
  [typescript-expert](../skills/typescript-expert/SKILL.md),
  [security](../skills/security/SKILL.md) (untrusted-content shapes).
- **B1,B2 [SERVER schema/migration]**: [drizzle-orm-patterns](../skills/drizzle-orm-patterns/SKILL.md),
  [postgresql-table-design](../skills/postgresql-table-design/SKILL.md),
  [typescript-expert](../skills/typescript-expert/SKILL.md).
- **B3,B4 [SERVER reader/resolver]**: [onion-architecture](../skills/onion-architecture/SKILL.md),
  [security](../skills/security/SKILL.md) (path traversal / symlink escape / untrusted docs),
  [typescript-expert](../skills/typescript-expert/SKILL.md),
  [zod](../skills/zod/SKILL.md) (DTO validation).
- **B3,B6,B7,B8 [SERVER routes/service]**: [onion-architecture](../skills/onion-architecture/SKILL.md),
  [fastify-best-practices](../skills/fastify-best-practices/SKILL.md),
  [drizzle-orm-patterns](../skills/drizzle-orm-patterns/SKILL.md) (repository),
  [security](../skills/security/SKILL.md), [zod](../skills/zod/SKILL.md),
  [typescript-expert](../skills/typescript-expert/SKILL.md).
- **B5 [container]**: [onion-architecture](../skills/onion-architecture/SKILL.md),
  [typescript-expert](../skills/typescript-expert/SKILL.md).
- **B-T1..T5 [server tests]**: [typescript-expert](../skills/typescript-expert/SKILL.md),
  [security](../skills/security/SKILL.md), [zod](../skills/zod/SKILL.md).
- **C1 [client hooks]**: [frontend-architecture](../skills/frontend-architecture/SKILL.md),
  [next-best-practices](../skills/next-best-practices/SKILL.md),
  [react-best-practices](../skills/react-best-practices/SKILL.md),
  [typescript-expert](../skills/typescript-expert/SKILL.md).
- **C2–C6 [client UI]**: [frontend-architecture](../skills/frontend-architecture/SKILL.md),
  [next-best-practices](../skills/next-best-practices/SKILL.md),
  [react-best-practices](../skills/react-best-practices/SKILL.md),
  [security](../skills/security/SKILL.md) (render untrusted doc text as data, never HTML),
  [typescript-expert](../skills/typescript-expert/SKILL.md).
- **C-T1,C-T2 [client tests]**: [react-testing-library](../skills/react-testing-library/SKILL.md),
  [typescript-expert](../skills/typescript-expert/SKILL.md).

## 10. File ownership (multi-agent partition)

Three non-overlapping slices. **A is a hard prerequisite for B and C** (both consume the new/widened
contracts). B and C run in parallel after A merges.

- **Slice A — SHARED contracts** · `[SPAWN]` · **owns exactly**:
  `server/src/vendor/shared/contracts/{trace,context,knowledge}.ts` + that copy's barrel, AND the
  identical `client/src/vendor/shared/contracts/{trace,context,knowledge}.ts` + barrel. Owns ALL
  vendored-contract edits so both copies stay byte-identical (root `INSIGHTS.md:31`). Neither B nor
  C touches `*/vendor/shared/**`. Reuse pattern: mirror the existing `Skill`/`Agent` object style
  in `knowledge.ts:121,176` and the `specs`/`specs_read` fields in `trace.ts:43,87`.
- **Slice B — SERVER** · `[SPAWN]` · **owns exactly**: `server/src/**` except
  `server/src/vendor/**`, plus `server/test/**`. Includes the new `modules/project-context/`,
  schema + regenerated migration, container wiring, agents/skills persistence, and the
  `run-executor` wiring. Reuse patterns to read (one file each, no re-exploration):
  clone read `repo-intel/service.ts:781`; facade `container.ts:120`; enabled-order skills
  `agents/repository.ts:191` + `run-executor.ts:395`; degrade try/catch `run-executor.ts:186,416`;
  tokenizer port usage `repo-intel/pipeline/full.ts:234`; specs slot `run-executor.ts:209-239`.
- **Slice C — CLIENT** · `[SPAWN]` · **owns exactly**: `client/src/**` except
  `client/src/vendor/**`, plus `client/messages/**`. Project Context page, Context tab, skill
  section, trace UI, hooks, i18n. Reuse patterns: global repo-scoped page `/conventions`
  (`client/INSIGHTS.md:32`); mirror `agents/[id]/_components/AgentEditor/_components/SkillsTab/`
  for the Context tab; trace render `RunTraceDrawer/_components/TraceBody/TraceBody.tsx:39-85`.

No slice is `[INLINE]` — each is substantial. Ownership boundary is the `server/**` vs
`client/**` vs `vendor/shared/**` split with no overlapping file.

```mermaid
flowchart LR
  A[Slice A — SHARED contracts<br/>widen specs_read + add context.ts + DTOs] --> B[Slice B — SERVER<br/>reader + resolver + persistence + run-executor]
  A --> C[Slice C — CLIENT<br/>Project Context page + tabs + trace UI]
```

## 11. Acceptance criteria (runnable checks)

Lanes taken verbatim from each spec AC's `verify:` field.

- **Typecheck (all packages):** `cd server && pnpm typecheck` · `cd client && pnpm typecheck` ·
  `cd reviewer-core && pnpm typecheck` — all green (contract change ripples both vendored copies).
- **Arch lint:** `cd server && pnpm lint:arch` — 0 errors (no cross-module coupling; resolver has
  no `llm` import; Drizzle only in repository).
- **Server unit (AC-2,3,4,9,12,13,14,15,18,19 unit lanes):**
  `cd server && pnpm exec vitest run --exclude '**/*.it.test.ts'`.
- **Server IT (AC-1,5,6,7,10,11,16,17 it lanes):**
  `cd server && pnpm exec vitest run .it.test` (Docker required — `project-context.it.test.ts`).
- **Client unit/RTL (AC-8,9 editor; AC-17,18 trace render):** `cd client && pnpm test`.
- **Zero-LLM (AC-19):** in `project-context.it.test.ts`, inject
  `overrides.llm = { openai: new MockLLMProvider('openai'), anthropic: new MockLLMProvider('anthropic') }`
  + `overrides.secrets = { get: async () => undefined }`, run a review, assert every mock's
  `.calls.length === 0` for the resolve path (only the review's single model pass counts).
- **Baseline-identical empty case (AC-14/EC-5):** an agent with no attachments produces a prompt
  with no `## Project context` section and `specs_read: []`.

## 12. Risks / do-not-touch

- **Migrations are regenerate-only** — after editing `db/schema/*.ts`, run `pnpm db:generate`;
  NEVER hand-edit `server/src/db/migrations/**`. Boot does not auto-migrate — IT uses `startPg()`
  which runs migrations.
- **`*/vendor/shared/**` edited at source in BOTH copies** — Slice A owns both; a one-sided edit
  compiles in one package and fails the other's typecheck/`.parse`.
- **`vendor/ui/nav.ts`** is under `client/src/vendor/ui/` — treated as do-not-touch UI. Confirm the
  nav-entry mechanism the way `/conventions` did it; if the nav list is genuinely vendored, add the
  entry through the sanctioned path rather than editing vendored UI primitives.
- **Untrusted content is DATA** — every injected doc goes through `wrapUntrusted` + `INJECTION_GUARD`
  only (never system/instruction slots); the client must render doc text as text, never as HTML.
- **Path safety** — resolver MUST validate `resolve(cloneRoot, path)` stays under `cloneRoot` and
  reject symlink escape (`realpath`) BEFORE any read (EC-6); no absolute paths, no `..`.
- **Token budget overflow is in-order skip**, never mid-document truncation; a single doc larger
  than the whole budget is skipped and recorded (EC-2).
- **`.nullish()` vs `.nullable()`** on new contract fields — use `.default([])` for `context_docs`
  so existing fixtures/rows don't break (server `INSIGHTS.md:46`).

## 13. Implementer contract

- Read-before-edit; one task at a time in the numbered order (respect deps).
- **Invoke the linked skills (§9) before editing** the matching files.
- **Stay inside your slice's files** (§10) — A never leaves `*/vendor/shared/**`; B never touches
  `client/**` or `vendor/**`; C never touches `server/**` or `vendor/**`. Same branch, no collisions.
- After each task: `pnpm typecheck` (your package) + unit tests
  (`pnpm exec vitest run --exclude '**/*.it.test.ts'` server, `pnpm test` client). Server: also
  `pnpm lint:arch`. Do NOT commit — the user commits.
- Slice B: after schema edits run `pnpm db:generate`; never hand-edit migrations.
- Reuse the cited `file:line` patterns instead of re-exploring the codebase.
