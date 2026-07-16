# Implementation Plan — Export to CI

**Spec:** SPEC-04 — `specs/2026-07-12-export-to-ci.md` (status: approved, 33 EARS ACs:
AC-1…AC-30 + AC-14a, AC-25a, AC-30a)
**Execution mode:** `single-agent` (one ordered sequence — NOT parallel file-ownership slices)

---

## 1. Goal

Deploy a fully-configured DevDigest review agent onto a *target* repo's GitHub Actions so it
reviews every PR automatically, with no dependency on anyone's local machine. The studio
serializes the agent to a self-contained CI bundle (`AgentManifest` YAML + skill files + empty
`memory.jsonl` + the bundled `agent-runner` + a **secure-by-construction** workflow), installs
it by opening a `devdigest/ci` PR (or exporting a zip), and later ingests each run's
`devdigest-result.json` back into the DB on a manual "Refresh". The generated workflow is the
security surface (lethal trifecta: reads untrusted PR text, writes to a public PR, holds an LLM
key) — minimal permissions, no committed secrets, `pull_request` never `pull_request_target`,
no comment triggers, and a keyless run is a **neutral skip** not a blocking failure. The net-new
work is the server `ci` module, a two-method extension of the `GitHubClient` port (for ingest),
one `ci_runs` schema column-set, the Export Wizard UI + CI tab, and the workspace CI Runs page.
`agent-runner/` is a **frozen dependency** — do not modify `agent-runner/src/**`.

---

## 2. Requirement check

**Verified against the actual code (not trusted blindly):**
- DB schema `ci_installations` / `ci_runs` (`server/src/db/schema/ci.ts`), `agent_runs.source
  enum('local','ci')` + `blockers` + nullable `pr_id` (`server/src/db/schema/runs.ts`) — confirmed.
- Zod contracts in `server/src/vendor/shared/contracts/eval-ci.ts` (`CiTarget`, `CiFile`,
  `AgentManifest`, `CiExportInput`, `CiInstallation`, `CiExport`, `CiRunStatus`, `CiRun`,
  `CiResultArtifact`) — confirmed; `Agent.ci_fail_on` persisted — confirmed. **No Zod
  data-contract change is required.** Note `CiRun` already declares `agent` + `duration_s` as
  `.nullish()` (derived on read), and `CiResultArtifact` carries `duration_ms`.
- `OctokitGitHubClient.commitFiles` / `openPullRequest` / `findOpenPr`
  (`server/src/adapters/github/octokit.ts:245-349`) — confirmed, reuse for Install.
- `agent-runner` reads `DEVDIGEST_POST_AS` (`agent-runner/src/index.ts:33`), writes
  `devdigest-result.json`, build script `ncc build src/index.ts -o dist`
  (`agent-runner/package.json`). **`agent-runner/dist/` does not exist yet** — must be built.
- i18n `client/messages/en/ci.json` has `exportWizard.*` / `ciTab.*` / `runs.*` (canonical) +
  overlapping `publishDialog.*` (prune) + dead `runs.autoRefresh` (drop) — confirmed.
- `ExportWizardSteps.tsx` primitive (`client/src/vendor/ui/ExportWizardSteps.tsx`), the
  `ConfigTab`/`SkillsTab`/`ContextTab` tab pattern (`TABS` in
  `client/src/app/agents/[id]/_components/AgentEditor/constants.ts`, `VALID_TABS` in
  `client/src/app/agents/[id]/_lib/useAgentEditorPage.ts:11`), and the `eval/page.tsx`
  workspace-route + `nav.ts` precedent — confirmed.

**Two implementation-level gaps found and CONFIRMED by the coordinator (build to both):**
1. **`GitHubClient` port has no ingest capability.** `server/src/vendor/shared/adapters.ts:143`
   exposes only `commitFiles`/`openPullRequest`/`findOpenPr`/list/get — **nothing to list
   workflow runs or download an artifact**. AC-30a's "poll GitHub via the existing GitHub port"
   is not literally satisfiable, so the plan **adds two methods** (`listWorkflowRuns`,
   `downloadRunArtifact`) to the port — a *port-interface* change (both vendored `adapters.ts`
   copies), distinct from the frozen Zod data contracts.
2. **`ci_runs` has no GitHub-Actions-run-id column** (`server/src/db/schema/ci.ts:14`), which
   AC-25a's idempotency key requires; and no duration column, which AC-28/AC-30 require to render
   after reload. Plan adds `github_run_id` + `duration_ms` and regenerates the migration via
   `pnpm db:generate` (never hand-edited).

**Recommendations accepted by the coordinator:** both gaps above; single-agent sequential mode;
the 5-screenshot design is the wizard/CI-tab layout reference (folded into §7).
**Residual assumptions:** A1–A4 from the spec hold. **AC-24** (deterministic verdict) is enforced
in the **frozen** `agent-runner` and already unit-tested there (`agent-runner/src/run.test.ts`) —
no new task, cited only.

**AC → task traceability:** every AC-1…AC-30 (+14a/25a/30a) maps to at least one task in §8;
map is inline in §8 and repeated in §11. No AC is left uncovered.

---

## 3. Execution mode

**single-agent, sequential.** One implementer executes §8 top-to-bottom. Ordering is
dependency-driven: shared port + schema + adapters first → pure generators + their security unit
tests → repository → container wiring → service → routes → backend IT → then the frontend that
calls those endpoints → client tests → e2e. No file-ownership partitioning.

---

## 4. Scope

**In scope:** server `ci` module (export/generate/install/ingest/list); `GitHubClient` port
extension + octokit + mock impl; `ci_runs` schema columns + migration regen; Export Wizard (4
steps); CI tab on the agent editor; workspace CI Runs page; manual-refresh ingest; "Fail CI on"
wired to the existing `ci_fail_on` via the existing agent-update endpoint; i18n cleanup.

**Out of scope (do NOT build):** CircleCI/Jenkins/Generic CLI generation (disabled "coming
soon" cards only); modifying `agent-runner/src/**` (frozen); populating `memory.jsonl` (empty
only); secret verification (surface only, never a GitHub call); any Zod data-contract change;
any background/auto poller, interval, or public CI→API push endpoint (AC-30a); the multi-agent
review service / PR feed (sibling worktree).

---

## 5. Module map consulted

- **`server/src/modules/ci/`** (new) — the onion module. Template: `server/src/modules/agents/`
  (routes → thin service → pure repository). Read `server/README.md` + `onion-architecture`.
- **`server/src/adapters/github/`** + **`server/src/adapters/mocks.ts`** — port implementations.
- **`server/src/vendor/shared/adapters.ts`** — the `GitHubClient` port interface (mirrored in
  `client/src/vendor/shared/adapters.ts` — no sync script, edit both, root INSIGHTS 2026-06-17).
- **`server/src/db/schema/ci.ts`** + **`runs.ts`** — the two run-tracking tables.
- **`server/src/platform/container.ts`** — composition root (foreign-repo getters, github port,
  new runner-bundle reader).
- **`agent-runner/`** — frozen; only its **built `dist/index.js`** is consumed as a `CiFile`.
- **`client/src/app/agents/[id]/_components/AgentEditor/`** — CI tab + wizard host.
- **`client/src/app/`** (new `ci-runs/` route) — workspace CI Runs page (pattern: `eval/`).
- **`client/messages/en/ci.json`**, **`client/src/vendor/ui/nav.ts`**,
  **`client/src/components/app-shell/helpers.ts`**, **`shell.json`** — i18n/nav.

---

## 6. Insights to respect

- **root INSIGHTS 2026-07-12 · gha-gotcha** — a GHA step `if:` **cannot** reference `secrets.*`.
  For AC-14a, map the secret into an `env:` var first, then gate `if: ${{ env.OPENROUTER_API_KEY
  != '' }}`. Mandatory two-line indirection in the workflow generator. (`INSIGHTS.md:54`.)
- **root INSIGHTS 2026-07-12 · codebase-pattern** — two run tables coexist by design; CI ingest
  writes **both** `agent_runs` (source='ci') and `ci_runs` in the same transaction; no FK
  between them yet (correlate by agent_id + pr_number + timestamp). (`INSIGHTS.md:37`.)
- **root INSIGHTS 2026-06-17 · codebase-pattern** — `vendor/shared/` has **no sync script**;
  the `GitHubClient` port edit must be applied **identically** to server AND client
  `adapters.ts`. (`INSIGHTS.md:32`.)
- **root INSIGHTS 2026-07-04 · antipattern** — a GET/list envelope must return the **record
  shape**; volatile compute-time facts (duration, cost, status) must be persisted, not returned
  only at ingest time — drives AC-30 and the new `duration_ms` column. (`INSIGHTS.md:22`.)
- **server INSIGHTS 2026-06-22 · codebase-pattern** — a service needing another module's repo
  must use a **container getter** (`container.agentsRepo` / `skillsRepo`), never `new
  XRepository()` or a sibling-module import (`no-cross-module-coupling` = error). Importing a
  sibling's pure `helpers.ts` is an accepted `warn` only. (`server/INSIGHTS.md:29`.)
- **server INSIGHTS 2026-06-21 · codebase-pattern** — run `pnpm lint:arch` before finishing;
  service = zero Drizzle imports, domain stays pure, repository = only Drizzle site.
  (`server/INSIGHTS.md:35`.)
- **server INSIGHTS 2026-06-17/2026-06-23/2026-06-28 · IT hermeticity** — route IT tests live in
  `server/test/*.it.test.ts`; inject `overrides.github` (MockGitHubClient), and `overrides.secrets
  = { get: async () => undefined }` + `overrides.llm` to prove **zero** model calls at export
  (Inputs: 0 LLM calls). (`server/INSIGHTS.md:19-20,24`.)
- **server INSIGHTS 2026-07-05 · codebase-pattern** — module domain files are **flat** (no
  `domain/` subfolder); place `workflow.ts`/`manifest.ts` as siblings under `modules/ci/`.
  (`server/INSIGHTS.md:40`.)
- **server INSIGHTS 2026-07-05 · workspace-scoping** — enforce workspace filtering IN the query
  for reads that return sensitive content; never fetch by id alone and trust the caller.
  (`server/INSIGHTS.md:42`.)
- **client INSIGHTS 2026-07-04 · antipattern** — adding an editor tab needs THREE runtime-only
  edits typecheck/units miss: `TABS` (constants.ts) + render switch (AgentEditor.tsx) + the
  `VALID_TABS` whitelist (`useAgentEditorPage.ts:11`, currently
  `["config","skills","context","evals"]`), plus the i18n label. Adding a nav item needs
  `nav.ts` + `activeKeyFor()` + the `shell.json` `nav.<key>` label or every route white-screens.
  (`client/INSIGHTS.md:28`.)
- **client INSIGHTS 2026-06-22 · codebase-pattern** — a workspace-global page (like `/eval`)
  reads active repo via `useActiveRepo()` and gates hooks on `enabled: !!repoId`; nav uses a
  plain `href`. (`client/INSIGHTS.md:33`.)
- **client INSIGHTS 2026-06-21 · antipattern** — client pages are `"use client"` (recharts can't
  render in RSC); keep the new route a client component. (`client/INSIGHTS.md:22`.)
- **client INSIGHTS 2026-06-17 · convention** — cost renders `formatCost` ("—" for null, never
  "$0.00"); reuse `client/src/lib/format-cost.ts` on the CI Runs table. (`client/INSIGHTS.md:17`.)

---

## 7. Files to modify / create (grouped, verified paths)

### Shared port (edit BOTH copies identically — no sync script)
- `server/src/vendor/shared/adapters.ts` — add to `GitHubClient`:
  `listWorkflowRuns(repo, opts): Promise<WorkflowRunMeta[]>` and
  `downloadRunArtifact(repo, runId, artifactName): Promise<string | null>` (returns the
  `devdigest-result.json` text, or null if absent); add `WorkflowRunMeta` type (`runId`,
  `prNumber`, `htmlUrl`, `headSha`, `conclusion`, `createdAt`, `updatedAt`).
- `client/src/vendor/shared/adapters.ts` — **identical** edit.

### Server — DB schema
- `server/src/db/schema/ci.ts` — add `githubRunId text('github_run_id')` (idempotency key,
  AC-25a) + `durationMs integer('duration_ms')` (AC-28/30) to `ciRuns`. Regenerate migration via
  `cd server && pnpm db:generate` (do NOT hand-edit `server/src/db/migrations/**`).

### Server — adapters
- `server/src/adapters/github/octokit.ts` — implement the two new methods on
  `OctokitGitHubClient` (`octokit.rest.actions.listWorkflowRunsForRepo` filtered to
  `event=pull_request`, `status=completed`; `listWorkflowRunArtifacts` + `downloadArtifact`
  → unzip → read `devdigest-result.json`). Reuse `withRetry`/`withTimeout`.
- `server/src/adapters/mocks.ts` — add the two methods to `MockGitHubClient` (fixture-driven).

### Server — new `ci` module `server/src/modules/ci/`
- `constants.ts` — `CI_BRANCH='devdigest/ci'`, `WORKFLOW_PATH='.github/workflows/
  devdigest-review.yml'`, `RUNNER_PATH='.devdigest/runner/index.js'`, `MANIFEST_DIR`,
  `SKILLS_DIR`, `MEMORY_PATH`, PR title/commit message, `RESULT_ARTIFACT_NAME`/filename.
- `types.ts` — internal domain types (generation input, ingest row shapes).
- `manifest.ts` (pure) — agent config + linked skills → `AgentManifest` → deterministic YAML.
- `workflow.ts` (pure) — `buildWorkflowYaml(input)`: the security-critical GHA generator.
- `helpers.ts` (pure) — `buildCiFiles({manifestYaml, skillFiles, memory, runnerBundle,
  workflowYaml})` → `CiFile[]` with correct paths + `editable` flags; row→DTO mappers
  (`toCiInstallationDto`, `toCiRunDto`).
- `repository.ts` (Drizzle only) — `insertInstallation`, `findInstallationByAgentRepo`,
  `listInstallationsForAgent`, `findCiRunByGithubRunId`, `insertCiRunAndAgentRun` (one tx),
  `listCiRuns(workspaceId, filters)` (join agents for `agent` name + ms→`duration_s`).
- `service.ts` (application) — `exportCi`, `refreshCi`, `listRuns`, `listInstallations`.
- `routes.ts` (presentation) — declared Zod schemas, one service call each.

### Server — wiring
- `server/src/platform/container.ts` — add a runner-bundle reader (see §10 note) + confirm/add
  `agentsRepo` + `skillsRepo` lazy getters; nothing else.
- `server/src/modules/index.ts` — register `ci` (one import + one entry).

### Server — tests
- `server/src/modules/ci/workflow.test.ts` (unit) — literal YAML assertions (AC-8..18, 14a).
- `server/src/modules/ci/manifest.test.ts` + `helpers.test.ts` (unit) — file-set / editable /
  empty-memory / manifest-serialize (AC-4,5,6).
- `server/test/ci-export.it.test.ts`, `server/test/ci-ingest.it.test.ts` (IT) — AC-3,7,19-30a.

### Client
- `client/messages/en/ci.json` — **prune** `publishDialog.*`; **delete** `runs.autoRefresh`;
  keep `exportWizard.*`/`ciTab.*`/`runs.*`. Add `editor.tabs.ci` to the agents namespace
  (`client/messages/en/agents.json`) + a `nav.ci-runs` label to `client/messages/en/shell.json`.
- `client/src/lib/hooks/ci.ts` (new) — TanStack Query hooks (`useExportCi`, `useAgentCi`,
  `useCiRuns`, `useRefreshCi`). Mirror an existing eval hook in `client/src/lib/hooks/`.
- `client/src/app/agents/[id]/_components/AgentEditor/constants.ts` — add `{key:'ci',
  labelKey:'editor.tabs.ci', icon:...}` to `TABS`.
- `client/src/app/agents/[id]/_components/AgentEditor/AgentEditor.tsx` — render `<CiTab>` case.
- `client/src/app/agents/[id]/_lib/useAgentEditorPage.ts` — add `"ci"` to `VALID_TABS`.
- `client/src/app/agents/[id]/_components/AgentEditor/_components/CiTab/**` (new) — the CI tab
  (screenshot 5) + the Export Wizard (screenshots 1-4) colocated as `_components/ExportWizard/*`.
- `client/src/app/ci-runs/page.tsx` + `client/src/app/ci-runs/_components/CiRunsView/**` (new) —
  workspace CI Runs page.
- `client/src/vendor/ui/nav.ts` — add `{key:'ci-runs', label:'CI Runs', icon:..., href:
  '/ci-runs', gKey:...}` to a NAV group (eval precedent, `nav.ts:35`).
- `client/src/components/app-shell/helpers.ts` — map `/ci-runs` prefix in `activeKeyFor()`.
- e2e: `e2e/**` — one spec for the wizard flow (AC-1,2,15,17).

**Design reference — Export Wizard + CI tab (screenshots 1-5, coordinator-described):**
1. **Target** — modal "Export to CI" / subtitle "Run {agentName} automatically on pull
   requests"; `ExportWizardSteps` header (1 Target–2 Preview–3 Configure–4 Install); 2×2 grid of
   target cards (GitHub Actions = selected + "recommended" badge + "Runs on pull_request
   events"; CircleCI/Jenkins/Generic CLI **disabled**). Continue bottom-right.
2. **Preview** — two panes: left "FILES TO CREATE" vertical list (`.devdigest/agents/<slug>.yaml`,
   `.devdigest/skills/<slug>.md` per skill, `.devdigest/memory.jsonl`,
   `.github/workflows/devdigest-review.yml` selected by default); right = selected file path
   header + "editable" pill (workflow only) + code viewer. Back/Continue.
3. **Configure** — "Trigger" pill toggles (opened ✓, synchronize ✓, reopened ✗ default);
   "Secrets expected" table (`OPENROUTER_API_KEY` not-set/ready, `GITHUB_TOKEN` auto-provided) +
   caption; "Post results as" radio (GitHub review [recommended] / PR comment / None); info
   callout on blocking merges ("set Fail CI on + required status check, no GitHub App"). Back/Continue.
4. **Install** — two stacked selectable cards: "Open a PR with these files" (recommended,
   selected) / "Copy files as a zip"; "GitHub Action setup docs →" link. Back/**Install**.
5. **CI tab** (entry point) — "CI deployment" header, "Active in N repos" pill, "Update CI
   config" button, "+ Add to CI" button (opens wizard); list of installed repos (repo name +
   "GitHub Actions" badge + status pill + relative timestamp) + "+ Add repository" row.

---

## 8. Ordered task checklist

> Single agent, execute top-to-bottom. **Production tasks** first, then **test tasks**. Each task
> lists the AC(s)/US it satisfies for spec→plan→code tracing.

### Production tasks

- [ ] **T1 [SHARED]** Extend the `GitHubClient` port with `listWorkflowRuns` +
  `downloadRunArtifact` + `WorkflowRunMeta`, **identically** in `server/src/vendor/shared/
  adapters.ts` AND `client/src/vendor/shared/adapters.ts`. — *enables AC-30a; deps: none.*
- [ ] **T2 [SERVER]** Implement both methods in `OctokitGitHubClient`
  (`adapters/github/octokit.ts`) and `MockGitHubClient` (`adapters/mocks.ts`). — *AC-30a;
  deps: T1.*
- [ ] **T3 [SERVER]** Add `github_run_id` + `duration_ms` to `ciRuns` in `db/schema/ci.ts`;
  run `cd server && pnpm db:generate` to emit the migration (never hand-edit). — *AC-25a, AC-28,
  AC-30; deps: none.*
- [ ] **T4 [SERVER]** `modules/ci/constants.ts` + `types.ts` (paths, branch, PR/commit copy,
  generation/ingest types). — *deps: none.*
- [ ] **T5 [SERVER]** `modules/ci/manifest.ts` (pure) — agent+skills → `AgentManifest` →
  deterministic YAML. **Verify `server/package.json` has a YAML serializer** (`yaml`); if absent,
  add it or hand-roll deterministic output — AC-7 round-trip requires stable field ordering. —
  *AC-7; deps: T4.*
- [ ] **T6 [SERVER]** `modules/ci/workflow.ts` (pure) `buildWorkflowYaml(input)` — the
  security-critical generator: `permissions: contents:read + pull-requests:write` only (AC-10);
  `on: pull_request` with `types:` = request triggers (AC-12, AC-16), never `pull_request_target`
  and no `issue_comment`/`pull_request_review_comment` (AC-13); steps = checkout → setup-node →
  run `node .devdigest/runner/index.js` → upload-artifact, no `uses: devdigest/*` (AC-8, AC-9);
  runner step sets `DEVDIGEST_POST_AS` (AC-14, AC-18); **map `OPENROUTER_API_KEY` secret into
  step `env:` then gate `if: ${{ env.OPENROUTER_API_KEY != '' }}`** (AC-14a — never `if:
  secrets.*`, per root INSIGHTS 2026-07-12); key appears only as `${{ secrets.OPENROUTER_API_KEY
  }}` and nowhere else (AC-11). — *AC-8..18, 14a; deps: T4.*
- [ ] **T7 [SERVER]** `modules/ci/helpers.ts` (pure) — `buildCiFiles(...)` assembles `CiFile[]`
  with exact paths + `editable` (workflow=true, all others=false); empty `memory.jsonl`; DTO
  mappers. Runner-bundle text passed in as a param (kept pure). — *AC-4, AC-5, AC-6; deps: T4,T5,T6.*
- [ ] **T8 [SERVER]** `modules/ci/repository.ts` (Drizzle only) — install insert/find,
  `listInstallationsForAgent`, `findCiRunByGithubRunId`, `insertCiRunAndAgentRun` (single tx:
  `agent_runs` source='ci' + `ci_runs`), `listCiRuns(workspaceId, filters)` (join agents for
  name + ms→`duration_s`). Workspace-scope every read in the query (server INSIGHTS 2026-07-05).
  — *AC-22, AC-25a, AC-26, AC-27, AC-28, AC-29, AC-30; deps: T3.*
- [ ] **T9 [SERVER]** `platform/container.ts` — add a **runner-bundle reader** injected into the
  ci service (see §10 note: resolves `<repo-root>/agent-runner/dist/index.js`, throws a clear
  "run `pnpm build` in agent-runner/" error if missing — A3), and confirm/add `agentsRepo` +
  `skillsRepo` getters. — *AC-4 (bundle file); deps: T4.*
- [ ] **T10 [SERVER]** `modules/ci/service.ts` (application) — `exportCi` (reject `target≠'gha'`
  → AC-3; load agent+skills via `container.agentsRepo/skillsRepo`; generate strings + read
  bundle; assemble files; `action='open_pr'` → `findOpenPr` then `commitFiles` to `devdigest/ci`
  + `openPullRequest` into `base`, else `action='files'` returns files; persist installation;
  return `CiExport`) → AC-19,20,21,22; `refreshCi` (per installation: `listWorkflowRuns` completed
  pull_request; for each unseen run id → `downloadRunArtifact` → `CiResultArtifact.safeParse`,
  reject malformed atomically → AC-25; skip if `findCiRunByGithubRunId` hits → AC-25a; else
  `insertCiRunAndAgentRun`, `pr_id=null` when PR unknown → AC-26,27; poll uses `container.github`
  with the user's token, no background timer → AC-30a); `listRuns`/`listInstallations` map to
  DTOs. Zero LLM calls. — *AC-3,19-22,25,25a,26,27,30a; deps: T2,T7,T8,T9.*
- [ ] **T11 [SERVER]** `modules/ci/routes.ts` + register in `modules/index.ts`:
  `POST /agents/:id/export-ci` (`CiExportInput`→`CiExport`); `POST /ci/refresh` (manual ingest,
  workspace-scoped — the ONLY ingest trigger, no public push route → AC-30a); `GET /ci/runs`
  (→ `CiRun[]`, AC-28/30); `GET /agents/:id/ci` (installations + this agent's runs, AC-29).
  **"Fail CI on" reuses the existing `PUT /agents/:id` `ci_fail_on`** — no new endpoint (AC-23).
  — *AC-23,28,29,30,30a; deps: T10.*
- [ ] **T12 [CLIENT]** i18n cleanup in `client/messages/en/ci.json` (prune `publishDialog.*`,
  delete `runs.autoRefresh`) + add `editor.tabs.ci` (agents namespace) + `nav.ci-runs`
  (shell.json). — *supports US-1,11,12; deps: none (do before UI).*
- [ ] **T13 [CLIENT]** `lib/hooks/ci.ts` — `useExportCi`, `useAgentCi`, `useCiRuns`,
  `useRefreshCi` (TanStack Query; mirror an existing hook). — *AC-28,29; deps: T11.*
- [ ] **T14 [CLIENT]** CI tab wiring (all three edits + label): `TABS` (constants.ts),
  render switch (`AgentEditor.tsx`), `VALID_TABS` += `"ci"` (`useAgentEditorPage.ts`). Build
  `CiTab` (screenshot 5): installations grouped by repo (status + timestamp), this agent's run
  history, **"Fail CI on" selector writing `ci_fail_on` via the agent-update mutation** (AC-23),
  "+ Add to CI" opening the wizard. — *AC-23,29; deps: T12,T13.*
- [ ] **T15 [CLIENT]** Export Wizard (`_components/ExportWizard/*`, screenshots 1-4) using
  `ExportWizardSteps`: Target (gha only selectable, others disabled → AC-2), Preview (file list +
  editable-only workflow), Configure (opened/synchronize checked, reopened unchecked default →
  AC-15; secrets panel, NO GitHub call → AC-17; post_as radio), Install (open_pr default / zip).
  Opens on Target (AC-1). — *AC-1,2,15,17; deps: T13,T14.*
- [ ] **T16 [CLIENT]** Workspace CI Runs page: `app/ci-runs/page.tsx` + `_components/CiRunsView`
  (table: PR, repo, agent, verdict/status, findings, cost via `formatCost`, duration, Actions
  link → AC-28) with a manual **Refresh** button (`runs.refresh`/`runs.refreshing`, no auto-poll
  → AC-30a); nav wiring (`nav.ts` + `activeKeyFor()` + `shell.json` label). — *AC-28,30,30a;
  deps: T13.*

### Test tasks

- [ ] **T17 [TEST-UNIT]** `modules/ci/workflow.test.ts` — literal string assertions on the
  generated YAML: exact `permissions` (AC-10), no `pull_request_target` (AC-12), no comment
  triggers / no body-branching (AC-13), secret only as `${{ secrets.OPENROUTER_API_KEY }}`
  (AC-11), `env` map + `if: env.OPENROUTER_API_KEY != ''` (AC-14a), `DEVDIGEST_POST_AS` set incl.
  `=none` (AC-14, AC-18), `node .devdigest/runner/index.js` + no `uses: devdigest/*` (AC-8),
  every non-comment line documented (AC-9), `types:` == triggers (AC-16). — *deps: T6.*
- [ ] **T18 [TEST-UNIT]** `modules/ci/manifest.test.ts` + `helpers.test.ts` — exact file set +
  paths (AC-4), empty memory (AC-5), editable flags (AC-6), manifest serialize/re-parse shape
  (supports AC-7). — *deps: T5,T7.*
- [ ] **T19 [TEST-IT]** `server/test/ci-export.it.test.ts` — inject `MockGitHubClient` +
  offline secrets/llm (prove 0 LLM calls): reject `target≠gha` (AC-3), manifest round-trip
  deep-equals current config (AC-7), open_pr commits `devdigest/ci` + opens PR, never default
  branch (AC-19), existing PR → update branch not a 2nd PR (AC-20), files action returns files
  no PR (AC-21), persists `ci_installations` + returns `CiExport` (AC-22), `ci_fail_on` via
  `PUT /agents/:id` (AC-23). — *deps: T11.*
- [ ] **T20 [TEST-IT]** `server/test/ci-ingest.it.test.ts` — malformed artifact rejected
  atomically, no partial writes (AC-25), idempotent per Actions run id (AC-25a), dual-write
  `agent_runs`(source='ci')+`ci_runs` (AC-26), unknown PR → `agent_runs.pr_id=null` + `ci_runs`
  still written (AC-27), list envelope carries full record shape post-reload (AC-28,30), refresh
  is the only ingest path / no background poller / no public push endpoint (AC-30a). — *deps: T11.*
- [ ] **T21 [TEST-UNIT/RTL]** Client tests: wizard defaults (triggers checked/unchecked, secrets
  panel makes no fetch) + CI tab "Fail CI on" mutation + CI Runs table render. — *supports
  AC-15,17,23,28; deps: T14,T15,T16.*
- [ ] **T22 [TEST-E2E]** `e2e/**` — one spec: "Add to CI" opens wizard on Target (AC-1), non-gha
  disabled (AC-2), Configure defaults (AC-15), secrets panel no GitHub call (AC-17). — *deps: T15.*

> **AC-24** (deterministic verdict) is enforced + unit-tested in the **frozen** `agent-runner`
> (`agent-runner/src/run.test.ts`) — no task here; cited for traceability only.

### Task dependency graph

```mermaid
flowchart TD
  T1[T1 port iface] --> T2[T2 octokit+mock]
  T3[T3 schema+migration]
  T4[T4 constants/types] --> T5[T5 manifest]
  T4 --> T6[T6 workflow gen]
  T5 --> T7[T7 buildCiFiles]
  T6 --> T7
  T3 --> T8[T8 repository]
  T4 --> T9[T9 container+bundle reader]
  T2 --> T10[T10 service]
  T7 --> T10
  T8 --> T10
  T9 --> T10
  T10 --> T11[T11 routes+register]
  T6 --> T17[T17 workflow unit tests]
  T5 --> T18[T18 gen unit tests]
  T7 --> T18
  T11 --> T19[T19 export IT]
  T11 --> T20[T20 ingest IT]
  T11 --> T13[T13 client hooks]
  T12[T12 i18n] --> T14[T14 CI tab]
  T13 --> T14
  T14 --> T15[T15 wizard]
  T13 --> T16[T16 CI Runs page]
  T15 --> T21[T21 RTL]
  T16 --> T21
  T15 --> T22[T22 e2e]
```

---

## 9. Skills per task

- **T1** — [typescript-expert](../skills/typescript-expert/SKILL.md),
  [security](../skills/security/SKILL.md).
- **T2** — [onion-architecture](../skills/onion-architecture/SKILL.md),
  [typescript-expert](../skills/typescript-expert/SKILL.md),
  [security](../skills/security/SKILL.md).
- **T3, T8** — [drizzle-orm-patterns](../skills/drizzle-orm-patterns/SKILL.md),
  [postgresql-table-design](../skills/postgresql-table-design/SKILL.md),
  [onion-architecture](../skills/onion-architecture/SKILL.md),
  [typescript-expert](../skills/typescript-expert/SKILL.md).
- **T4, T7** — [onion-architecture](../skills/onion-architecture/SKILL.md),
  [typescript-expert](../skills/typescript-expert/SKILL.md).
- **T5** — [zod](../skills/zod/SKILL.md),
  [onion-architecture](../skills/onion-architecture/SKILL.md),
  [typescript-expert](../skills/typescript-expert/SKILL.md).
- **T6** — [security](../skills/security/SKILL.md) (the whole point — secure workflow),
  [onion-architecture](../skills/onion-architecture/SKILL.md),
  [typescript-expert](../skills/typescript-expert/SKILL.md).
- **T9** — [onion-architecture](../skills/onion-architecture/SKILL.md),
  [security](../skills/security/SKILL.md),
  [typescript-expert](../skills/typescript-expert/SKILL.md).
- **T10** — [onion-architecture](../skills/onion-architecture/SKILL.md),
  [security](../skills/security/SKILL.md),
  [typescript-expert](../skills/typescript-expert/SKILL.md),
  [zod](../skills/zod/SKILL.md) (`CiResultArtifact.safeParse`).
- **T11** — [fastify-best-practices](../skills/fastify-best-practices/SKILL.md),
  [onion-architecture](../skills/onion-architecture/SKILL.md),
  [zod](../skills/zod/SKILL.md), [security](../skills/security/SKILL.md).
- **T12** — none code-level (i18n JSON); reuse existing keys.
- **T13** — [react-best-practices](../skills/react-best-practices/SKILL.md),
  [next-best-practices](../skills/next-best-practices/SKILL.md),
  [frontend-architecture](../skills/frontend-architecture/SKILL.md),
  [typescript-expert](../skills/typescript-expert/SKILL.md),
  [zod](../skills/zod/SKILL.md).
- **T14, T15, T16** — [frontend-architecture](../skills/frontend-architecture/SKILL.md),
  [next-best-practices](../skills/next-best-practices/SKILL.md),
  [react-best-practices](../skills/react-best-practices/SKILL.md),
  [typescript-expert](../skills/typescript-expert/SKILL.md).
- **T17, T18** — [typescript-expert](../skills/typescript-expert/SKILL.md),
  [security](../skills/security/SKILL.md), [zod](../skills/zod/SKILL.md).
- **T19, T20** — [onion-architecture](../skills/onion-architecture/SKILL.md),
  [drizzle-orm-patterns](../skills/drizzle-orm-patterns/SKILL.md),
  [zod](../skills/zod/SKILL.md), [security](../skills/security/SKILL.md).
- **T21** — [react-testing-library](../skills/react-testing-library/SKILL.md),
  [react-best-practices](../skills/react-best-practices/SKILL.md).
- **T22** — follow `e2e/README.md` (deterministic, no LLM).

---

## 10. Execution order & key dependencies (single-agent)

Natural ordering is **shared → schema → adapters → pure generators (+ their unit tests) →
repository → container → service → routes → backend IT → client hooks → CI tab → wizard → CI
Runs page → client/e2e tests**, exactly as numbered T1→T22. Hard dependencies:

- T5/T6/T7 (pure generators) must land **before** T10 (service) invokes them; their unit tests
  T17/T18 are the fast security feedback loop — write them right after the generator.
- T1→T2 (port then impl) and T3 (schema+migration) precede T8/T10.
- T11 (routes) precedes all client data work (T13+) and backend IT (T19/T20).
- **Runner-bundle read is I/O → it belongs in the service via an injected reader, NOT in pure
  helpers.** Recommended shape: a `runnerBundle(): string` reader on the container (or a small
  injected `readRunnerBundle` fn) that reads `<repo-root>/agent-runner/dist/index.js`; the pure
  `buildCiFiles(...)` receives the text as a parameter so it stays testable. The reader throws a
  clear error if `dist/index.js` is missing ("run `pnpm build` in agent-runner/ first" — A3).
  Before an export can succeed, `cd agent-runner && pnpm build` must have produced `dist/index.js`
  (gitignored — cannot be a checked-in static file; read fresh at export time).
- **Cross-module data** (agent config + linked skill bodies) is fetched via
  `container.agentsRepo` / `container.skillsRepo` getters — never `new AgentsRepository()` or an
  `import` from `modules/agents/*` (server INSIGHTS 2026-06-22; `no-cross-module-coupling` =
  build error). Importing `agents/helpers.ts` pure mappers is the only accepted `warn`.
- **Idempotency (AC-25a)** is keyed on `ci_runs.github_run_id`: the ingest tx checks
  `findCiRunByGithubRunId(runId)` first and short-circuits, which dedupes **both** rows (written
  together), so only `ci_runs` needs the new column — `agent_runs` does not.

---

## 11. Acceptance criteria (runnable checks, spec `verify:` lanes preserved)

- **Typecheck + arch (always):** `cd server && pnpm typecheck && pnpm lint:arch` (0 errors) and
  `cd client && pnpm typecheck`.
- **Unit (AC-4,5,6,8,9,10,11,12,13,14,14a,16,18):** `cd server && pnpm exec vitest run
  --exclude '**/*.it.test.ts' src/modules/ci` — the `workflow.test.ts` string assertions ARE the
  security acceptance checks (permissions block, no `pull_request_target`, no comment triggers,
  secret only via `${{ secrets.* }}`, `env`+`if` guard, `DEVDIGEST_POST_AS`, bundled-runner
  invocation, `types:`==triggers).
- **IT (AC-3,7,19,20,21,22,23,25,25a,26,27,28,29,30,30a):** `cd server && pnpm exec vitest run
  .it.test` (testcontainers Postgres; `pnpm db:migrate` must have run — Gotchas). Assert 0 LLM
  calls at export (`MockLLMProvider.calls.length === 0`).
- **Client unit/RTL (supports AC-15,17,23,28):** `cd client && pnpm test`.
- **e2e (AC-1,2,15,17):** `./scripts/e2e.sh` (real stack, no LLM).
- **AC-24:** already green in `agent-runner` (`agent-runner/src/run.test.ts`) — do not re-verify.
- **Live acceptance target (manual, not automated):** after merge + secrets, a real PR gets the
  agent's comments within ~1–2 min (spec Non-functional) — verified manually against a demo repo.
- **Runtime smoke (before commit, per repo policy):** `./scripts/dev.sh`, open an agent's CI
  tab, run the wizard against a throwaway repo (or `action='files'`), then click Refresh — the
  run appears on the CI Runs page and the CI tab after reload.

---

## 12. Risks / do-not-touch

- **Migrations are regenerate-only** — after T3's `db/schema/ci.ts` edit, run `pnpm db:generate`;
  never hand-edit `server/src/db/migrations/**`. New migration must be applied (`pnpm db:migrate`)
  before IT/dev — "relation … does not exist" means it didn't run (Gotchas).
- **`*/vendor/shared/**` edited at SOURCE in BOTH copies** — the T1 `GitHubClient` port edit must
  be byte-identical in `server/` and `client/` `adapters.ts`; forgetting one side compiles in one
  package and fails the other's typecheck (root INSIGHTS 2026-06-17).
- **`agent-runner/src/**` is FROZEN** — do not modify. Only consume its built `dist/index.js`.
  `dist/` is gitignored → the bundle is read fresh at export time; a stale/missing build must
  fail loudly (A3).
- **No Zod data-contract change** — build entirely on `eval-ci.ts` shapes. (The port-interface
  edit in T1 is a TS interface in `adapters.ts`, a different artifact — allowed.)
- **AC-30a is a hard boundary** — no background timer, no interval, no auto-refresh toggle
  (delete `runs.autoRefresh`), no public CI→API push endpoint. Ingest is user-Refresh only.
- **EC-8 (un-validated workflow edit)** and **EC-5 (per-agent filename collision)** are known,
  spec-accepted (recommendations R5/R3) — do NOT try to solve them here.
- **Nav/tab runtime wiring** (client INSIGHTS 2026-07-04) — a missing `VALID_TABS` entry silently
  falls back to Config; a missing `nav.<key>` label white-screens every route. Do all edits.

---

## 13. Implementer contract

- **Read before edit.** Read each module's `INSIGHTS.md` just-in-time (`server/INSIGHTS.md`,
  `client/INSIGHTS.md`) and the reference file cited per task before writing.
- **One task at a time, in order T1→T22.** Invoke the linked skills (§9) before editing.
- **Backend layering:** routes = Zod + one service call; service = no Drizzle, external calls via
  `container.<port>`; Drizzle only in `repository.ts`; `manifest.ts`/`workflow.ts`/`helpers.ts`
  stay **pure** (no fs/Fastify/Drizzle) — the runner-bundle read lives in the service via the
  injected reader.
- **After each task:** `cd server && pnpm typecheck && pnpm lint:arch` (backend) or
  `cd client && pnpm typecheck` (frontend), plus the relevant unit tests
  (`--exclude '**/*.it.test.ts'`). Run IT (`.it.test`) after T19/T20.
- **Do not commit** without explicit approval; `pr-self-review` runs at commit and any CRITICAL
  finding blocks it.
